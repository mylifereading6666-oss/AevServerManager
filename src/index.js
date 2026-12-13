import "dotenv/config";
import {
  Client, GatewayIntentBits, PermissionFlagsBits, ChannelType,
  EmbedBuilder, MessageFlags
} from "discord.js";
import { createClient } from "@supabase/supabase-js";

for (const key of ["DISCORD_TOKEN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
  if (!process.env[key]) throw new Error(`Missing environment variable: ${key}`);
}

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const client = new Client({ intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers] });

async function getSettings(guildId) {
  const { data, error } = await db.from("aev_discord_guild_settings")
    .select("*").eq("guild_id", guildId).maybeSingle();
  if (error) throw error;
  return data;
}
async function audit(guildId, actorId, action, targetId = null, details = {}) {
  const { error } = await db.from("aev_discord_audit_logs").insert({
    guild_id: guildId, actor_user_id: actorId, action, target_user_id: targetId, details
  });
  if (error) throw error;
}
async function saveResource(guildId, resourceType, resourceKey, discordId) {
  const { error } = await db.from("aev_discord_setup_resources").upsert({
    guild_id: guildId, resource_type: resourceType, resource_key: resourceKey, discord_id: discordId
  }, { onConflict: "guild_id,resource_type,resource_key" });
  if (error) throw error;
}
function hasAdminAccess(interaction, settings) {
  if (interaction.guild.ownerId === interaction.user.id ||
      interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  return interaction.member?.roles?.cache?.some(r => (settings?.admin_role_ids ?? []).includes(r.id)) ?? false;
}
async function ensureRole(guild, name) {
  return guild.roles.cache.find(r => r.name === name) ??
    await guild.roles.create({ name, reason: "AevServerManager setup" });
}
async function ensureCategory(guild, name) {
  return guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name === name) ??
    await guild.channels.create({ name, type: ChannelType.GuildCategory });
}
async function ensureText(guild, name, parent, overwrites) {
  return guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === name) ??
    await guild.channels.create({ name, type: ChannelType.GuildText, parent: parent.id, permissionOverwrites: overwrites });
}

client.once("ready", () => console.log(`Online: ${client.user.tag}`));

client.on("guildCreate", async guild => {
  const { error } = await db.from("aev_discord_guild_settings").upsert(
    { guild_id: guild.id, guild_name: guild.name }, { onConflict: "guild_id" });
  if (error) console.error("Guild registration failed:", error);
});

client.on("interactionCreate", async interaction => {
  if (!interaction.isChatInputCommand() || !interaction.guild) return;
  try {
    if (interaction.commandName === "ping") {
      await interaction.reply({ content: `Pong! WebSocket ${client.ws.ping}ms`, flags: MessageFlags.Ephemeral });
      return;
    }

    const settings = await getSettings(interaction.guildId);

    if (interaction.commandName === "setup") {
      if (!hasAdminAccess(interaction, null)) {
        await interaction.reply({ content: "サーバー管理者のみ実行できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      await interaction.deferReply({ flags: MessageFlags.Ephemeral });

      const memberRole = await ensureRole(interaction.guild, "メンバー");
      const staffRole = await ensureRole(interaction.guild, "管理スタッフ");
      const category = await ensureCategory(interaction.guild, "サーバー管理");
      const botMember = await interaction.guild.members.fetchMe();
      const overwrites = [
        { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
        { id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
        { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks] }
      ];
      const logChannel = await ensureText(interaction.guild, "管理ログ", category, overwrites);
      const reportChannel = await ensureText(interaction.guild, "通報", category, overwrites);

      const { error } = await db.from("aev_discord_guild_settings").upsert({
        guild_id: interaction.guildId, guild_name: interaction.guild.name,
        configured_by: interaction.user.id, staff_role_ids: [staffRole.id],
        log_channel_id: logChannel.id, setup_completed: true
      }, { onConflict: "guild_id" });
      if (error) throw error;

      await Promise.all([
        saveResource(interaction.guildId, "role", "member", memberRole.id),
        saveResource(interaction.guildId, "role", "staff", staffRole.id),
        saveResource(interaction.guildId, "category", "management", category.id),
        saveResource(interaction.guildId, "channel", "logs", logChannel.id),
        saveResource(interaction.guildId, "channel", "reports", reportChannel.id)
      ]);
      await audit(interaction.guildId, interaction.user.id, "setup_completed");
      await interaction.editReply("セットアップ完了。既存のロール・チャンネルは削除していません。管理スタッフへのロール付与は管理者が行ってください。");
      return;
    }

    if (!settings) {
      await interaction.reply({ content: "先に管理者が /setup を実行してください。", flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.commandName === "warn") {
      const staff = interaction.member.roles.cache.some(r => settings.staff_role_ids.includes(r.id));
      if (!hasAdminAccess(interaction, settings) && !staff) {
        await interaction.reply({ content: "管理スタッフのみ実行できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      const user = interaction.options.getUser("member", true);
      const target = await interaction.guild.members.fetch(user.id).catch(() => null);
      if (!target) {
        await interaction.reply({ content: "対象メンバーが見つかりません。", flags: MessageFlags.Ephemeral });
        return;
      }
      if (target.id === interaction.guild.ownerId ||
          target.permissions.has(PermissionFlagsBits.Administrator) ||
          target.roles.cache.some(r => (settings.admin_role_ids ?? []).includes(r.id))) {
        await interaction.reply({ content: "管理者は処罰対象外です。", flags: MessageFlags.Ephemeral });
        return;
      }

      const reason = interaction.options.getString("reason", true);
      const type = interaction.options.getString("type", true);
      const { data: inserted, error: insertError } = await db.from("aev_discord_member_strikes").insert({
        guild_id: interaction.guildId, user_id: user.id, username: user.tag,
        violation_type: type, reason, source: "admin", created_by: interaction.user.id
      }).select("id").single();
      if (insertError) throw insertError;

      const { count, error: countError } = await db.from("aev_discord_member_strikes")
        .select("id", { count: "exact", head: true })
        .eq("guild_id", interaction.guildId).eq("user_id", user.id);
      if (countError) throw countError;

      let banned = false;
      if (count >= settings.warning_limit && settings.auto_ban_enabled) {
        await interaction.guild.members.ban(user.id, { reason: `警告${count}回目: ${reason}` });
        const { error } = await db.from("aev_discord_blacklist").upsert({
          guild_id: interaction.guildId, user_id: user.id, username: user.tag,
          reason: `警告${count}回目: ${reason}`, strike_id: inserted.id, banned_by: client.user.id
        }, { onConflict: "guild_id,user_id" });
        if (error) throw error;
        banned = true;
      }
      await audit(interaction.guildId, interaction.user.id, banned ? "member_banned" : "member_warned",
        user.id, { count, type, reason });

      const log = settings.log_channel_id && interaction.guild.channels.cache.get(settings.log_channel_id);
      if (log?.isTextBased()) {
        await log.send({ embeds: [new EmbedBuilder().setTitle(banned ? "自動BAN" : "警告記録")
          .setDescription(`対象: <@${user.id}>\n回数: ${count}/${settings.warning_limit}\n理由: ${reason}`).setTimestamp()] });
      }
      await interaction.reply({
        content: banned ? `4回目の違反を記録し、<@${user.id}>をBANしてサーバー別ブラックリストに登録しました。`
          : `警告を記録しました（${count}/${settings.warning_limit}）。`,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (interaction.commandName === "warnings") {
      const staff = interaction.member.roles.cache.some(r => settings.staff_role_ids.includes(r.id));
      if (!hasAdminAccess(interaction, settings) && !staff) {
        await interaction.reply({ content: "管理スタッフのみ実行できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      const user = interaction.options.getUser("member", true);
      const { data, error } = await db.from("aev_discord_member_strikes")
        .select("violation_type,reason,created_at").eq("guild_id", interaction.guildId)
        .eq("user_id", user.id).order("created_at", { ascending: false }).limit(10);
      if (error) throw error;
      const { count } = await db.from("aev_discord_member_strikes")
        .select("id", { count: "exact", head: true }).eq("guild_id", interaction.guildId).eq("user_id", user.id);
      const history = (data ?? []).map((x, i) =>
        `${i + 1}. [${x.violation_type}] ${x.reason} — ${new Date(x.created_at).toLocaleString("ja-JP")}`);
      await interaction.reply({
        content: `<@${user.id}> の警告: ${count ?? 0}回\n${history.join("\n") || "履歴はありません。"}`,
        flags: MessageFlags.Ephemeral
      });
    }
  } catch (error) {
    console.error("Command failed:", error);
    const message = "処理に失敗しました。Botの権限・Supabase設定・実行ログを確認してください。";
    if (interaction.deferred || interaction.replied) {
      await interaction.followUp({ content: message, flags: MessageFlags.Ephemeral }).catch(() => {});
    } else {
      await interaction.reply({ content: message, flags: MessageFlags.Ephemeral }).catch(() => {});
    }
  }
});

client.login(process.env.DISCORD_TOKEN);

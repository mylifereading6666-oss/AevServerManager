import "dotenv/config";
import {
  Client, GatewayIntentBits, PermissionFlagsBits, ChannelType,
  EmbedBuilder, MessageFlags, ButtonBuilder, ButtonStyle, ActionRowBuilder
} from "discord.js";
import { createClient } from "@supabase/supabase-js";
import { createSetupWizard } from "./setup-wizard.js";
import { createCommunityFeatures } from "./community-features.js";
import { createGovernance } from "./governance.js";
import { createYoutubeShorts } from "./youtube-shorts.js";

for (const key of ["DISCORD_TOKEN", "SUPABASE_URL", "SUPABASE_SERVICE_ROLE_KEY"]) {
  if (!process.env[key]) throw new Error(`Missing environment variable: ${key}`);
}

const db = createClient(process.env.SUPABASE_URL, process.env.SUPABASE_SERVICE_ROLE_KEY, {
  auth: { persistSession: false, autoRefreshToken: false }
});
const client = new Client({
  intents: [GatewayIntentBits.Guilds, GatewayIntentBits.GuildMembers, GatewayIntentBits.MessageContent]
});
const AI_MODEL = process.env.OPENAI_MODERATION_MODEL || "omni-moderation-latest";
const REVIEW_THRESHOLD = 0.65;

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
const setupWizard = createSetupWizard({ db, audit, saveResource });
const communityFeatures = createCommunityFeatures({ db, audit, saveResource });
const governance = createGovernance({ db, audit, client });
const youtubeShorts = createYoutubeShorts({ db, client, audit });
function memberHasAnyRole(member, roleIds = []) {
  const roles = member?.roles;
  if (Array.isArray(roles)) return roles.some(id => roleIds.includes(id));
  return roles?.cache?.some(role => roleIds.includes(role.id)) ?? false;
}
function hasAdminAccess(interaction, settings) {
  if (interaction.guild?.ownerId === interaction.user.id ||
      interaction.memberPermissions?.has(PermissionFlagsBits.Administrator)) return true;
  return memberHasAnyRole(interaction.member, settings?.admin_role_ids ?? []);
}
function hasStaffAccess(interaction, settings) {
  return hasAdminAccess(interaction, settings) ||
    memberHasAnyRole(interaction.member, settings?.staff_role_ids ?? []);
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
  const everyoneId = guild.roles.everyone.id;
  const isPrivate = channel =>
    channel.type === ChannelType.GuildText &&
    channel.parentId === parent.id &&
    channel.permissionOverwrites.cache.get(everyoneId)?.deny.has(PermissionFlagsBits.ViewChannel);
  const safeExisting = guild.channels.cache.find(c => c.name === name && isPrivate(c));
  if (safeExisting) return safeExisting;

  // 同名の公開チャンネルを流用しない。既存チャンネルは変更せず、別名で安全な管理用チャンネルを作成。
  let candidate = name;
  let suffix = 1;
  while (guild.channels.cache.some(c => c.name === candidate)) {
    candidate = `${name}-管理${suffix++}`;
  }
  return guild.channels.create({
    name: candidate, type: ChannelType.GuildText, parent: parent.id,
    permissionOverwrites: overwrites, reason: "AevServerManager private moderation channel"
  });
}

async function moderateText(text) {
  if (!process.env.OPENAI_API_KEY) throw new Error("OPENAI_API_KEY is not configured");
  const response = await fetch("https://api.openai.com/v1/moderations", {
    method: "POST",
    headers: {
      Authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      "Content-Type": "application/json"
    },
    body: JSON.stringify({ model: AI_MODEL, input: text.slice(0, 8000) }),
    signal: AbortSignal.timeout(10000)
  });
  if (!response.ok) {
    const body = await response.text();
    throw new Error(`Moderation API returned ${response.status}: ${body.slice(0, 300)}`);
  }
  const payload = await response.json();
  const result = payload.results?.[0];
  if (!result) throw new Error("Moderation API returned an empty result");
  const scores = result.category_scores ?? {};
  const categories = result.categories ?? {};
  const highScores = Object.entries(scores).filter(([, score]) => Number(score) >= REVIEW_THRESHOLD);
  return {
    flagged: Boolean(result.flagged) || highScores.length > 0,
    categories: Object.fromEntries(Object.entries(categories).filter(([, value]) => value === true)),
    scores: Object.fromEntries(highScores)
  };
}

async function postReviewCard(channel, review) {
  if (!channel?.isTextBased()) return;
  const categories = Object.keys(review.flagged_categories ?? {}).join(", ") || "要確認";
  const embed = new EmbedBuilder()
    .setTitle("AI監視：確認待ち")
    .setDescription(
      `投稿者: <@${review.user_id}>\nチャンネル: <#${review.channel_id}>\n検知カテゴリ: ${categories}\n\n**対象メッセージ**\n${String(review.message_content).slice(0, 2500)}`
    )
    .setFooter({ text: "AIの検知は確定判定ではありません。文脈を確認してください。" })
    .setTimestamp(new Date(review.created_at));
  const row = new ActionRowBuilder().addComponents(
    new ButtonBuilder().setCustomId(`aevreview:approve:${review.id}`).setLabel("違反として確定").setStyle(ButtonStyle.Danger),
    new ButtonBuilder().setCustomId(`aevreview:dismiss:${review.id}`).setLabel("問題なし").setStyle(ButtonStyle.Secondary)
  );
  await channel.send({ embeds: [embed], components: [row], allowedMentions: { parse: [] } });
}

async function resolveReview(interaction, reviewId, decision, settings) {
  const { data: review, error: fetchError } = await db.from("aev_discord_moderation_reviews")
    .select("*").eq("id", reviewId).eq("guild_id", interaction.guildId).maybeSingle();
  if (fetchError) throw fetchError;
  if (!review || review.status !== "pending") {
    await interaction.reply({ content: "この確認項目は既に処理済みか、見つかりません。", flags: MessageFlags.Ephemeral });
    return;
  }

  let target = null;
  if (decision === "approve") {
    target = await interaction.guild.members.fetch(review.user_id).catch(() => null);
    if (target && (target.id === interaction.guild.ownerId ||
      target.permissions.has(PermissionFlagsBits.Administrator) ||
      target.roles.cache.some(r => (settings.admin_role_ids ?? []).includes(r.id)))) {
      await interaction.reply({ content: "管理者は処罰対象外です。この項目は問題なしとして処理してください。", flags: MessageFlags.Ephemeral });
      return;
    }
  }

  const { data, error } = await db.rpc("aev_discord_resolve_review", {
    p_review_id: reviewId,
    p_actor_id: interaction.user.id,
    p_decision: decision
  });
  if (error) throw error;
  if (!data?.ok) {
    await interaction.reply({ content: "別のスタッフが先に処理したようです。", flags: MessageFlags.Ephemeral });
    return;
  }

  if (decision === "dismiss") {
    await audit(interaction.guildId, interaction.user.id, "ai_review_dismissed", review.user_id, { review_id: reviewId });
    await interaction.update({ content: "確認完了：問題なしとして処理しました。", embeds: [], components: [] });
    return;
  }

  let banRequestId = null;
  if (data.strike_count >= settings.warning_limit && settings.auto_ban_enabled) {
    banRequestId = await governance.createBanRequest(
      interaction.guild, review.user_id, review.username,
      `AI検知後にスタッフが違反確定：警告${data.strike_count}回目`,
      "ai_review", data.strike_count, interaction.user.id,
      { message_content: review.message_content, channel_id: review.channel_id, message_id: review.message_id }
    );
  }
  await audit(interaction.guildId, interaction.user.id, banRequestId ? "ban_approval_requested" : "ai_review_approved",
    review.user_id, { review_id: reviewId, strike_count: data.strike_count, ban_request_id: banRequestId });
  await interaction.update({
    content: banRequestId
      ? `スタッフ確認済み：警告${data.strike_count}回目。管理補佐の審査後、管理者の最終承認に回しました。`
      : `スタッフ確認済み：警告を記録しました（${data.strike_count}/${settings.warning_limit}）。`,
    embeds: [], components: []
  });
}

client.once("ready", () => { console.log(`Online: ${client.user.tag}`); youtubeShorts.start(); });
client.on("guildMemberAdd", member => communityFeatures.onMemberJoin(member).catch(error => console.error("Onboarding failed:", error)));

client.on("guildCreate", async guild => {
  const { error } = await db.from("aev_discord_guild_settings").upsert(
    { guild_id: guild.id, guild_name: guild.name }, { onConflict: "guild_id" });
  if (error) console.error("Guild registration failed:", error);
});

// AIによる検知は確認キューへの登録だけ。自動警告・自動削除はしません。
client.on("messageCreate", async message => {
  if (!message.guild || message.author.bot || message.webhookId || !message.content?.trim()) return;
  if (message.content.startsWith("/") || message.content.length > 8000) return;
  try {
    const settings = await getSettings(message.guild.id);
    if (!settings?.ai_moderation_enabled || !process.env.OPENAI_API_KEY) return;
    if (message.member?.permissions?.has(PermissionFlagsBits.Administrator)) return;
    if (message.member?.roles?.cache?.some(r => (settings.admin_role_ids ?? []).includes(r.id))) return;

    const result = await moderateText(message.content);
    if (!result.flagged) return;

    const { data, error } = await db.from("aev_discord_moderation_reviews").insert({
      guild_id: message.guild.id,
      message_id: message.id,
      channel_id: message.channel.id,
      user_id: message.author.id,
      username: message.author.tag,
      message_content: message.content.slice(0, 4000),
      flagged_categories: result.categories,
      category_scores: result.scores
    }).select("*").single();

    if (error?.code === "23505") return;
    if (error) throw error;
    const reviewChannel = settings.review_channel_id
      ? message.guild.channels.cache.get(settings.review_channel_id)
      : null;
    if (reviewChannel) await postReviewCard(reviewChannel, data);
    await governance.createBanRequest(
      message.guild, message.author.id, message.author.tag,
      "AIが疑わしいメッセージを検知しました。管理補佐と管理者が証拠を確認してください。",
      "ai_message", 0, null,
      { message_content: message.content, channel_id: message.channel.id, message_id: message.id }
    );
  } catch (error) {
    console.error("AI moderation failed:", error);
  }
});

client.on("interactionCreate", async interaction => {
  try {
    if (await governance.handle(interaction)) return;
    if (await communityFeatures.handle(interaction)) return;
    if (interaction.isModalSubmit() && interaction.customId.startsWith("aevsetup-modal:")) {
      await setupWizard.handleModal(interaction);
      return;
    }
    if ((interaction.isButton() || interaction.isStringSelectMenu()) &&
        interaction.customId.startsWith("aevsetup:")) {
      await setupWizard.handle(interaction);
      return;
    }
    if (interaction.isButton() && interaction.customId.startsWith("aevreview:")) {
      if (!interaction.guild) return;
      const settings = await getSettings(interaction.guildId);
      if (!settings || !hasStaffAccess(interaction, settings)) {
        await interaction.reply({ content: "管理スタッフのみ確認できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      const [, action, reviewId] = interaction.customId.split(":");
      await resolveReview(interaction, reviewId, action === "approve" ? "approve" : "dismiss", settings);
      return;
    }

    if (!interaction.isChatInputCommand() || !interaction.guild) return;
    if (interaction.commandName === "hire" || interaction.commandName === "fire") {
      const target = interaction.options.getUser("member", true);
      if (interaction.commandName === "hire") await governance.hire(interaction, target);
      else await governance.fire(interaction, target);
      return;
    }
    if (interaction.commandName === "role-review") {
      await communityFeatures.showRoleReview(interaction);
      return;
    }
    if (interaction.commandName === "ping") {
      await interaction.reply({ content: `Pong! WebSocket ${client.ws.ping}ms`, flags: MessageFlags.Ephemeral });
      return;
    }

    const settings = await getSettings(interaction.guildId);

    if (interaction.commandName === "rebuild") {
      if (!hasAdminAccess(interaction, null)) {
        await interaction.reply({ content: "サーバー管理者のみ実行できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      // Rebuild is a guided, non-destructive rerun: existing resources are reused where safe.
      await setupWizard.start(interaction);
      return;
    }

    if (interaction.commandName === "setup") {
      if (!hasAdminAccess(interaction, null)) {
        await interaction.reply({ content: "サーバー管理者のみ実行できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      await setupWizard.start(interaction);
      return;
    }

    if (!settings) {
      await interaction.reply({ content: "先に管理者が /setup を実行してください。", flags: MessageFlags.Ephemeral });
      return;
    }

    if (interaction.commandName === "ai-monitor") {
      if (!hasAdminAccess(interaction, settings)) {
        await interaction.reply({ content: "サーバー管理者のみ設定できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      const enabled = interaction.options.getBoolean("enabled", true);
      if (enabled && !process.env.OPENAI_API_KEY) {
        await interaction.reply({ content: "AI APIキーが実行環境に設定されていません。設定後にもう一度実行してください。", flags: MessageFlags.Ephemeral });
        return;
      }
      const { error } = await db.from("aev_discord_guild_settings")
        .update({ ai_moderation_enabled: enabled }).eq("guild_id", interaction.guildId);
      if (error) throw error;
      await audit(interaction.guildId, interaction.user.id, "ai_moderation_setting_changed", null, { enabled });
      await interaction.reply({
        content: enabled
          ? "AIテキスト監視を有効にしました。検知内容はAI確認待ちに送られ、スタッフの承認なしに警告・BANされません。"
          : "AIテキスト監視を無効にしました。",
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (interaction.commandName === "review") {
      if (!hasStaffAccess(interaction, settings)) {
        await interaction.reply({ content: "管理スタッフのみ確認できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      const { data, error } = await db.from("aev_discord_moderation_reviews")
        .select("*").eq("guild_id", interaction.guildId).eq("status", "pending")
        .order("created_at", { ascending: true }).limit(1).maybeSingle();
      if (error) throw error;
      if (!data) {
        await interaction.reply({ content: "確認待ちの項目はありません。", flags: MessageFlags.Ephemeral });
        return;
      }
      const embed = new EmbedBuilder().setTitle("AI監視：確認待ち")
        .setDescription(`投稿者: <@${data.user_id}>\nチャンネル: <#${data.channel_id}>\n\n${data.message_content.slice(0, 2500)}`)
        .setFooter({ text: "AIの検知は確定判定ではありません。文脈を確認してください。" });
      const row = new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`aevreview:approve:${data.id}`).setLabel("違反として確定").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`aevreview:dismiss:${data.id}`).setLabel("問題なし").setStyle(ButtonStyle.Secondary)
      );
      await interaction.reply({ embeds: [embed], components: [row], flags: MessageFlags.Ephemeral, allowedMentions: { parse: [] } });
      return;
    }

    if (interaction.commandName === "ban-request") {
      if (!hasStaffAccess(interaction, settings)) {
        await interaction.reply({ content: "管理者または管理補佐のみBAN審査を申請できます。", flags: MessageFlags.Ephemeral });
        return;
      }
      const user = interaction.options.getUser("member", true);
      const reason = interaction.options.getString("reason", true);
      const requestId = await governance.createBanRequest(
        interaction.guild, user.id, user.tag, reason, "manual_request", 0, interaction.user.id
      );
      await interaction.reply({
        content: `BAN審査を作成しました（${requestId}）。管理補佐の審査後、管理者の最終承認が必要です。`,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (interaction.commandName === "report") {
      const user = interaction.options.getUser("member", true);
      const reason = interaction.options.getString("reason", true);
      const evidence = interaction.options.getString("evidence") ?? "";
      if (user.id === interaction.user.id || user.bot || user.id === interaction.guild.ownerId) {
        await interaction.reply({ content: "自分自身・Bot・サーバー所有者は通報対象にできません。", flags: MessageFlags.Ephemeral });
        return;
      }
      const target = await interaction.guild.members.fetch(user.id).catch(() => null);
      if (target?.permissions.has(PermissionFlagsBits.Administrator) ||
          target?.roles.cache.some(r => (settings.admin_role_ids ?? []).includes(r.id))) {
        await interaction.reply({ content: "管理者アカウントはこの通報機能の対象外です。", flags: MessageFlags.Ephemeral });
        return;
      }
      const reportText = "通報理由：" + reason + (evidence ? "\n証拠・補足：" + evidence : "");
      let aiSummary = "AI分析は未実施";
      if (settings.ai_moderation_enabled && process.env.OPENAI_API_KEY) {
        try {
          const analysis = await moderateText(reportText);
          aiSummary = analysis.flagged
            ? "AIが要確認と判定（カテゴリ：" + Object.keys(analysis.categories ?? {}).filter(k => analysis.categories[k]).join(", ") + "）"
            : "AIによる要確認フラグなし（人による確認は継続）";
        } catch (analysisError) {
          console.error("Report AI triage failed:", analysisError);
          aiSummary = "AI分析に失敗（管理スタッフによる確認が必要）";
        }
      }
      const requestId = await governance.createBanRequest(
        interaction.guild, user.id, user.tag,
        reason + " / " + aiSummary,
        "user_report", 0, interaction.user.id,
        { message_content: evidence || reportText }
      );
      await interaction.reply({
        content: "通報を受け付けました。AIの分析結果と証拠を管理補佐・管理者の審査画面へ送りました。管理者の最終承認がない限りBANされません。受付ID：" + requestId,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (interaction.commandName === "warn") {
      const staff = memberHasAnyRole(interaction.member, settings.staff_role_ids);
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
      if (target.id === interaction.guild.ownerId || target.permissions.has(PermissionFlagsBits.Administrator) ||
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
      let banRequestId = null;
      if (count >= settings.warning_limit && settings.auto_ban_enabled) {
        banRequestId = await governance.createBanRequest(
          interaction.guild, user.id, user.tag, `警告${count}回目: ${reason}`,
          "manual_warn", count, interaction.user.id
        );
      }
      await audit(interaction.guildId, interaction.user.id, banRequestId ? "ban_approval_requested" : "member_warned",
        user.id, { count, type, reason, ban_request_id: banRequestId });
      const log = settings.log_channel_id && interaction.guild.channels.cache.get(settings.log_channel_id);
      if (log?.isTextBased()) await log.send({ embeds: [new EmbedBuilder()
        .setTitle(banRequestId ? "BAN審査依頼" : "警告記録")
        .setDescription(`対象: <@${user.id}>\n回数: ${count}/${settings.warning_limit}\n理由: ${reason}`).setTimestamp()] });
      await interaction.reply({
        content: banRequestId
          ? `警告${count}回目のため、管理補佐の審査後に管理者の最終判断へ回しました。`
          : `警告を記録しました（${count}/${settings.warning_limit}）。`,
        flags: MessageFlags.Ephemeral
      });
      return;
    }

    if (interaction.commandName === "warnings") {
      if (!hasStaffAccess(interaction, settings)) {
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

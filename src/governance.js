import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder,
  PermissionFlagsBits, MessageFlags
} from "discord.js";

const isAdmin = interaction => interaction.guild?.ownerId === interaction.user.id ||
  interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

export function createGovernance({ db, audit, client }) {
  async function getAssistant(guildId, userId) {
    const { data, error } = await db.from("aev_discord_assistants")
      .select("*").eq("guild_id", guildId).eq("user_id", userId).eq("status", "active").maybeSingle();
    if (error) throw error;
    return data;
  }

  async function hire(interaction, target) {
    if (!isAdmin(interaction)) {
      await interaction.reply({ content: "管理者だけが手伝い係を採用できます。", flags: MessageFlags.Ephemeral }); return;
    }
    if (target.id === interaction.guild.ownerId || target.id === client.user.id || target.bot) {
      await interaction.reply({ content: "サーバー所有者・Bot・Botアカウントは採用できません。", flags: MessageFlags.Ephemeral }); return;
    }
    const member = await interaction.guild.members.fetch(target.id).catch(() => null);
    if (!member) {
      await interaction.reply({ content: "対象ユーザーがサーバーにいません。", flags: MessageFlags.Ephemeral }); return;
    }
    if (member.permissions.has(PermissionFlagsBits.Administrator)) {
      await interaction.reply({ content: "既に管理者権限を持つユーザーは手伝い係として登録できません。", flags: MessageFlags.Ephemeral }); return;
    }
    const { data: guildSettings, error: settingsError } = await db.from("aev_discord_guild_settings")
      .select("admin_role_ids,staff_role_ids,setup_completed").eq("guild_id", interaction.guildId).maybeSingle();
    if (settingsError) throw settingsError;
    if (!guildSettings?.setup_completed) {
      await interaction.reply({ content: "先に管理者が /setup を完了してください。", flags: MessageFlags.Ephemeral }); return;
    }
    if (member.roles.cache.some(role => (guildSettings?.admin_role_ids ?? []).includes(role.id))) {
      await interaction.reply({ content: "Bot内で管理者として登録されているユーザーは、管理補佐には採用できません。", flags: MessageFlags.Ephemeral }); return;
    }
    const dangerous = [
      PermissionFlagsBits.Administrator, PermissionFlagsBits.ManageGuild,
      PermissionFlagsBits.ManageRoles, PermissionFlagsBits.ManageChannels,
      PermissionFlagsBits.ManageWebhooks, PermissionFlagsBits.BanMembers,
      PermissionFlagsBits.KickMembers
    ];
    if (dangerous.some(permission => member.permissions.has(permission))) {
      await interaction.reply({ content: "対象ユーザーは既に強い管理権限を持っています。安全のため管理補佐には採用できません。", flags: MessageFlags.Ephemeral }); return;
    }
    let role = interaction.guild.roles.cache.find(r => r.name === "管理補佐");
    if (role && (role.permissions.bitfield !== 0n || dangerous.some(permission => role.permissions.has(permission)))) {
      await interaction.reply({ content: "既存の「管理補佐」ロールに強い権限が付いています。管理者が権限を確認・整理してから再実行してください。", flags: MessageFlags.Ephemeral }); return;
    }
    if (!role) {
      role = await interaction.guild.roles.create({
        name: "管理補佐", color: 0x5865f2, permissions: [],
        reason: "AevServerManager assistant role; no privileged Discord permissions"
      });
    }
    const botMember = await interaction.guild.members.fetchMe();
    if (role.position >= botMember.roles.highest.position) {
      await interaction.reply({ content: "Botのロールより上に管理補佐ロールがあります。Botロールを上げてから再実行してください。", flags: MessageFlags.Ephemeral }); return;
    }
    await member.roles.add(role, "管理者による手伝い係採用");
    // 管理補佐には非公開のスタッフ領域だけを見せる。Discordの管理権限自体は付与しない。
    for (const channel of interaction.guild.channels.cache.values()) {
      const everyoneOverwrite = channel.permissionOverwrites?.cache?.get(interaction.guild.roles.everyone.id);
      if (everyoneOverwrite?.deny?.has(PermissionFlagsBits.ViewChannel)) {
        await channel.permissionOverwrites.edit(role, {
          ViewChannel: true, SendMessages: true, ReadMessageHistory: true
        }).catch(error => console.warn("Could not grant assistant channel access", channel.id, error.message));
      }
    }
    const { error } = await db.from("aev_discord_assistants").upsert({
      guild_id: interaction.guildId, user_id: target.id, username: target.tag,
      role_id: role.id, status: "active", hired_by: interaction.user.id,
      hired_at: new Date().toISOString(), fired_by: null, fired_at: null
    }, { onConflict: "guild_id,user_id" });
    if (error) throw error;
    const { data: settings } = await db.from("aev_discord_guild_settings")
      .select("staff_role_ids").eq("guild_id", interaction.guildId).maybeSingle();
    const staffIds = [...new Set([...(settings?.staff_role_ids ?? []), role.id])];
    await db.from("aev_discord_guild_settings").update({ staff_role_ids: staffIds })
      .eq("guild_id", interaction.guildId);
    await audit(interaction.guildId, interaction.user.id, "assistant_hired", target.id, { role_id: role.id });
    await interaction.reply({ content: `<@${target.id}> を管理補佐として採用しました。管理者・Botの権限は付与していません。`, flags: MessageFlags.Ephemeral });
  }

  async function fire(interaction, target) {
    if (!isAdmin(interaction)) {
      await interaction.reply({ content: "管理者だけが手伝い係を解雇できます。", flags: MessageFlags.Ephemeral }); return;
    }
    const record = await getAssistant(interaction.guildId, target.id);
    if (!record) {
      await interaction.reply({ content: "このユーザーは現在、管理補佐ではありません。", flags: MessageFlags.Ephemeral }); return;
    }
    const member = await interaction.guild.members.fetch(target.id).catch(() => null);
    if (member && record.role_id && member.roles.cache.has(record.role_id)) {
      await member.roles.remove(record.role_id, "管理者による管理補佐解雇");
    }
    const { error } = await db.from("aev_discord_assistants").update({
      status: "fired", fired_by: interaction.user.id, fired_at: new Date().toISOString()
    }).eq("id", record.id);
    if (error) throw error;
    await audit(interaction.guildId, interaction.user.id, "assistant_fired", target.id, {});
    await interaction.reply({ content: `<@${target.id}> を管理補佐から解雇しました。審査・スタッフ権限は失効しました。`, flags: MessageFlags.Ephemeral });
  }

  async function createBanRequest(guild, targetId, username, reason, source, strikeCount = 0, createdBy = null) {
    if (targetId === guild.ownerId || targetId === client.user.id) throw new Error("サーバー所有者またはBotはBAN対象にできません。");
    const target = await guild.members.fetch(targetId).catch(() => null);
    if (target?.permissions.has(PermissionFlagsBits.Administrator)) throw new Error("管理者権限を持つユーザーはBAN審査対象外です。");
    const { data: pending } = await db.from("aev_discord_ban_requests")
      .select("id").eq("guild_id", guild.id).eq("user_id", targetId).eq("status", "pending").limit(1).maybeSingle();
    if (pending) return pending.id;
    const { data, error } = await db.from("aev_discord_ban_requests").insert({
      guild_id: guild.id, user_id: targetId, username: username ?? "",
      reason, source, strike_count: strikeCount, created_by: createdBy
    }).select("*").single();
    if (error?.code === "23505") {
      const { data: alreadyPending, error: lookupError } = await db.from("aev_discord_ban_requests")
        .select("id").eq("guild_id", guild.id).eq("user_id", targetId).eq("status", "pending").maybeSingle();
      if (lookupError) throw lookupError;
      if (alreadyPending) return alreadyPending.id;
    }
    if (error) throw error;
    const { data: settings } = await db.from("aev_discord_guild_settings")
      .select("review_channel_id,log_channel_id").eq("guild_id", guild.id).maybeSingle();
    const channel = (settings?.review_channel_id && guild.channels.cache.get(settings.review_channel_id)) ||
      (settings?.log_channel_id && guild.channels.cache.get(settings.log_channel_id)) ||
      guild.channels.cache.find(c => c.name.includes("AI確認待ち") && c.isTextBased());
    if (channel?.isTextBased()) {
      const embed = new EmbedBuilder().setColor(0xe74c3c).setTitle("BAN審査の承認待ち")
        .setDescription(`対象：<@${targetId}>\n理由：${reason}\n経路：${source}\n警告回数：${strikeCount}`)
        .addFields(
          { name: "必要な承認", value: "管理者1人 ＋ 現役の管理補佐2人" },
          { name: "現在の承認", value: "管理者 0/1・管理補佐 0/2" }
        ).setFooter({ text: `ban-request:${data.id}` }).setTimestamp();
      await channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId(`aevban:approve:${data.id}`).setLabel("賛成").setStyle(ButtonStyle.Danger),
        new ButtonBuilder().setCustomId(`aevban:reject:${data.id}`).setLabel("反対").setStyle(ButtonStyle.Secondary)
      )], allowedMentions: { parse: [] } });
    }
    await audit(guild.id, createdBy, "ban_approval_requested", targetId, { request_id: data.id, source, strike_count: strikeCount });
    return data.id;
  }

  async function vote(interaction, requestId, decision) {
    const admin = isAdmin(interaction);
    const assistant = admin ? null : await getAssistant(interaction.guildId, interaction.user.id);
    if (!admin && !assistant) {
      await interaction.reply({ content: "BAN審査は管理者または現役の管理補佐だけが行えます。", flags: MessageFlags.Ephemeral }); return;
    }
    const { data: request, error: requestError } = await db.from("aev_discord_ban_requests")
      .select("*").eq("id", requestId).eq("guild_id", interaction.guildId).maybeSingle();
    if (requestError) throw requestError;
    if (!request || request.status !== "pending") {
      await interaction.reply({ content: "このBAN審査は既に終了しています。", flags: MessageFlags.Ephemeral }); return;
    }
    if (request.user_id === interaction.user.id) {
      await interaction.reply({ content: "自分自身が対象の審査には投票できません。", flags: MessageFlags.Ephemeral }); return;
    }
    const { error: voteError } = await db.from("aev_discord_ban_votes").insert({
      request_id: requestId, guild_id: interaction.guildId, voter_id: interaction.user.id,
      voter_type: admin ? "admin" : "assistant", decision
    });
    if (voteError?.code === "23505") {
      await interaction.reply({ content: "この審査には既に投票済みです。", flags: MessageFlags.Ephemeral }); return;
    }
    if (voteError) throw voteError;
    if (decision === "reject") {
      await db.from("aev_discord_ban_requests").update({ status: "rejected", decided_at: new Date().toISOString() })
        .eq("id", requestId).eq("status", "pending");
      await audit(interaction.guildId, interaction.user.id, "ban_request_rejected", request.user_id, { request_id: requestId });
      await interaction.update({ content: "BAN審査は反対票により却下されました。BANは実行されません。", embeds: [], components: [] });
      return;
    }
    const { data: votes, error: countError } = await db.from("aev_discord_ban_votes")
      .select("voter_type,decision").eq("request_id", requestId);
    if (countError) throw countError;
    const adminYes = (votes ?? []).filter(v => v.voter_type === "admin" && v.decision === "approve").length;
    const assistantVoterIds = (votes ?? []).filter(v => v.voter_type === "assistant" && v.decision === "approve").map(v => v.voter_id);
    const { data: activeAssistants, error: activeError } = await db.from("aev_discord_assistants")
      .select("user_id").eq("guild_id", interaction.guildId).eq("status", "active").in("user_id", assistantVoterIds.length ? assistantVoterIds : ["__none__"]);
    if (activeError) throw activeError;
    const activeIds = new Set((activeAssistants ?? []).map(x => x.user_id));
    const assistantYes = assistantVoterIds.filter(id => activeIds.has(id)).length;
    if (adminYes < 1 || assistantYes < 2) {
      const progress = new EmbedBuilder().setColor(0xe67e22).setTitle("BAN審査の承認待ち")
        .setDescription(`対象：<@${request.user_id}>\n理由：${request.reason}\n経路：${request.source}\n警告回数：${request.strike_count}`)
        .addFields(
          { name: "管理者の承認", value: `${adminYes}/1`, inline: true },
          { name: "管理補佐の承認", value: `${assistantYes}/2`, inline: true },
          { name: "状態", value: "必要な承認数に達するまでBANしません。" }
        ).setFooter({ text: `ban-request:${requestId}` });
      await interaction.update({
        content: "投票を記録しました。審査ボタンは必要な承認数に達するまで有効です。",
        embeds: [progress],
        components: [new ActionRowBuilder().addComponents(
          new ButtonBuilder().setCustomId(`aevban:approve:${requestId}`).setLabel("賛成").setStyle(ButtonStyle.Danger),
          new ButtonBuilder().setCustomId(`aevban:reject:${requestId}`).setLabel("反対").setStyle(ButtonStyle.Secondary)
        )]
      });
      return;
    }
    const { data: claimed, error: claimError } = await db.from("aev_discord_ban_requests")
      .update({ status: "approved", decided_at: new Date().toISOString() })
      .eq("id", requestId).eq("status", "pending").select("id").maybeSingle();
    if (claimError) throw claimError;
    if (!claimed) {
      await interaction.update({ content: "別の処理で審査が終了しました。", embeds: [], components: [] }); return;
    }
    try {
      const target = await interaction.guild.members.fetch(request.user_id).catch(() => null);
      if (target?.permissions.has(PermissionFlagsBits.Administrator) || request.user_id === interaction.guild.ownerId || request.user_id === client.user.id) {
        throw new Error("対象者は管理者またはBotのためBANできません。");
      }
      await interaction.guild.members.ban(request.user_id, { reason: `承認済みBAN：${request.reason}` });
      const { error: blacklistError } = await db.from("aev_discord_blacklist").upsert({
        guild_id: interaction.guildId, user_id: request.user_id, username: request.username,
        reason: request.reason, banned_by: client.user.id
      }, { onConflict: "guild_id,user_id" });
      if (blacklistError) throw blacklistError;
      await db.from("aev_discord_ban_requests").update({ status: "executed", executed_at: new Date().toISOString() }).eq("id", requestId);
      await audit(interaction.guildId, interaction.user.id, "approved_ban_executed", request.user_id, { request_id: requestId });
      await interaction.update({ content: "管理者1人・管理補佐2人の承認を確認し、BANとブラックリスト登録を実行しました。", embeds: [], components: [] });
    } catch (error) {
      await db.from("aev_discord_ban_requests").update({ status: "failed", execution_error: String(error.message).slice(0, 500) }).eq("id", requestId);
      await interaction.update({ content: `承認数は満たしましたがBAN処理に失敗しました：${error.message}`, embeds: [], components: [] });
    }
  }

  async function handle(interaction) {
    if (interaction.isButton() && interaction.customId.startsWith("aevban:")) {
      const [, action, id] = interaction.customId.split(":");
      await vote(interaction, id, action === "approve" ? "approve" : "reject"); return true;
    }
    return false;
  }
  return { hire, fire, createBanRequest, handle, getAssistant };
}

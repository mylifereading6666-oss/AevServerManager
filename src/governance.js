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

  async function createBanRequest(guild, targetId, username, reason, source, strikeCount = 0, createdBy = null, evidence = {}) {
    if (targetId === guild.ownerId || targetId === client.user.id) throw new Error("サーバー所有者またはBotはBAN対象にできません。");
    const target = await guild.members.fetch(targetId).catch(() => null);
    const { data: guildConfig } = await db.from("aev_discord_guild_settings")
      .select("admin_role_ids").eq("guild_id", guild.id).maybeSingle();
    if (target?.permissions.has(PermissionFlagsBits.Administrator) ||
        target?.roles.cache.some(r => (guildConfig?.admin_role_ids ?? []).includes(r.id))) {
      throw new Error("管理者権限を持つユーザーはBAN審査対象外です。");
    }
    const { data: pending } = await db.from("aev_discord_ban_requests")
      .select("id").eq("guild_id", guild.id).eq("user_id", targetId).eq("status", "pending").limit(1).maybeSingle();
    if (pending) return pending.id;
    const { data: assistants, error: assistantsError } = await db.from("aev_discord_assistants")
      .select("user_id").eq("guild_id", guild.id).eq("status", "active");
    if (assistantsError) throw assistantsError;
    const eligibleIds = [...new Set((assistants ?? []).map(x => x.user_id))];
    const { data, error } = await db.from("aev_discord_ban_requests").insert({
      guild_id: guild.id, user_id: targetId, username: username ?? "",
      reason, source, strike_count: strikeCount, created_by: createdBy,
      assistant_eligible_ids: eligibleIds, assistant_total_count: eligibleIds.length,
      assistant_review_status: eligibleIds.length ? "pending" : "skipped",
      evidence_text: evidence.message_content ?? null,
      evidence_channel_id: evidence.channel_id ?? null,
      evidence_message_id: evidence.message_id ?? null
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
      const evidenceText = data.evidence_text ? "\n\n**証拠メッセージ**\n" + String(data.evidence_text).slice(0, 1800) : "";
      const embed = new EmbedBuilder().setColor(0xe67e22).setTitle(eligibleIds.length ? "BAN審査：管理補佐の証拠確認" : "BAN審査：管理者の最終判断")
        .setDescription("対象：<@" + targetId + ">\n理由：" + reason + "\n経路：" + source + "\n警告回数：" + strikeCount + evidenceText)
        .addFields(
          { name: "管理補佐の審査", value: eligibleIds.length ? "現役管理補佐の過半数が賛成した場合も、BANには管理者の最終承認が必要です。" : "現役管理補佐がいないため、管理者の判断に委ねます。" },
          { name: "重要", value: "AI判定・管理補佐の投票だけではBANされません。管理者が最終承認した場合のみ実行します。" }
        ).setFooter({ text: "ban-request:" + data.id }).setTimestamp();
      const buttons = eligibleIds.length
        ? [
            new ButtonBuilder().setCustomId("aevban:assistant:approve:" + data.id).setLabel("賛成").setStyle(ButtonStyle.Success),
            new ButtonBuilder().setCustomId("aevban:assistant:reject:" + data.id).setLabel("反対").setStyle(ButtonStyle.Secondary)
          ]
        : [
            new ButtonBuilder().setCustomId("aevban:final:approve:" + data.id).setLabel("最終承認してBAN").setStyle(ButtonStyle.Danger),
            new ButtonBuilder().setCustomId("aevban:final:reject:" + data.id).setLabel("却下・BANしない").setStyle(ButtonStyle.Secondary)
          ];
      await channel.send({ embeds: [embed], components: [new ActionRowBuilder().addComponents(buttons)], allowedMentions: { parse: [] } });
    }
    await audit(guild.id, createdBy, "ban_approval_requested", targetId, { request_id: data.id, source, strike_count: strikeCount });
    return data.id;
  }

  async function assistantVote(interaction, requestId, decision) {
    if (isAdmin(interaction)) {
      await interaction.reply({ content: "管理者は管理補佐投票ではなく、最終審査を行ってください。", flags: MessageFlags.Ephemeral }); return;
    }
    const assistant = await getAssistant(interaction.guildId, interaction.user.id);
    if (!assistant) {
      await interaction.reply({ content: "現役の管理補佐だけがこの段階に投票できます。", flags: MessageFlags.Ephemeral }); return;
    }
    const { data: request, error } = await db.from("aev_discord_ban_requests")
      .select("*").eq("id", requestId).eq("guild_id", interaction.guildId).maybeSingle();
    if (error) throw error;
    if (!request || request.status !== "pending" || request.assistant_review_status !== "pending") {
      await interaction.reply({ content: "管理補佐の審査は終了しています。", flags: MessageFlags.Ephemeral }); return;
    }
    if (!(request.assistant_eligible_ids ?? []).includes(interaction.user.id)) {
      await interaction.reply({ content: "この審査の投票対象ではありません。", flags: MessageFlags.Ephemeral }); return;
    }
    if (request.user_id === interaction.user.id) {
      await interaction.reply({ content: "自分自身が対象の審査には投票できません。", flags: MessageFlags.Ephemeral }); return;
    }
    const { error: voteError } = await db.from("aev_discord_ban_votes").insert({
      request_id: requestId, guild_id: interaction.guildId, voter_id: interaction.user.id,
      voter_type: "assistant", decision
    });
    if (voteError?.code === "23505") {
      await interaction.reply({ content: "この審査には既に投票済みです。", flags: MessageFlags.Ephemeral }); return;
    }
    if (voteError) throw voteError;

    const eligible = request.assistant_eligible_ids ?? [];
    const { data: activeRows, error: activeError } = await db.from("aev_discord_assistants")
      .select("user_id").eq("guild_id", interaction.guildId).eq("status", "active")
      .in("user_id", eligible.length ? eligible : ["__none__"]);
    if (activeError) throw activeError;
    const activeIds = new Set((activeRows ?? []).map(x => x.user_id));
    const total = eligible.filter(id => activeIds.has(id)).length;
    const { data: votes, error: countError } = await db.from("aev_discord_ban_votes")
      .select("voter_id,decision").eq("request_id", requestId).eq("voter_type", "assistant");
    if (countError) throw countError;
    const validVotes = (votes ?? []).filter(v => activeIds.has(v.voter_id));
    const yes = validVotes.filter(v => v.decision === "approve").length;
    const no = validVotes.filter(v => v.decision === "reject").length;
    const remaining = Math.max(0, total - validVotes.length);
    const majority = Math.floor(total / 2) + 1;
    let stage = "pending";
    if (total === 0 || yes + remaining < majority) stage = "deferred";
    else if (yes >= majority) stage = "recommended";

    if (stage === "pending") {
      const embed = new EmbedBuilder().setColor(0xe67e22).setTitle("BAN審査：管理補佐の投票中")
        .setDescription("対象：<@" + request.user_id + ">\n理由：" + request.reason +
          "\n\n賛成 " + yes + " / 反対 " + no + " / 未投票 " + remaining +
          "\n過半数に必要：" + majority + "票")
        .addFields({ name: "重要", value: "この段階ではBANされません。投票終了後、管理者が最終判断します。" })
        .setFooter({ text: "ban-request:" + requestId });
      await interaction.update({ content: "投票を記録しました。", embeds: [embed], components: [new ActionRowBuilder().addComponents(
        new ButtonBuilder().setCustomId("aevban:assistant:approve:" + requestId).setLabel("賛成").setStyle(ButtonStyle.Success),
        new ButtonBuilder().setCustomId("aevban:assistant:reject:" + requestId).setLabel("反対").setStyle(ButtonStyle.Secondary)
      )] });
      return;
    }

    const { data: changed, error: updateError } = await db.from("aev_discord_ban_requests")
      .update({ assistant_review_status: stage })
      .eq("id", requestId).eq("status", "pending").eq("assistant_review_status", "pending")
      .select("id").maybeSingle();
    if (updateError) throw updateError;
    if (!changed) {
      await interaction.update({ content: "審査段階が既に更新されています。", embeds: [], components: [] }); return;
    }
    await audit(interaction.guildId, interaction.user.id, "assistant_ban_review_completed", request.user_id,
      { request_id: requestId, recommendation: stage, yes, no, total });
    const summary = new EmbedBuilder().setColor(0xe74c3c).setTitle("管理補佐審査完了：管理者の最終判断待ち")
      .setDescription("対象：<@" + request.user_id + ">\n理由：" + request.reason +
        "\n経路：" + request.source + "\n警告回数：" + request.strike_count +
        (request.evidence_text ? "\n\n**証拠メッセージ**\n" + String(request.evidence_text).slice(0, 1800) : ""))
      .addFields(
        { name: "管理補佐の結論", value: stage === "recommended" ? "過半数賛成：BAN推奨" : "過半数未達：管理者判断" },
        { name: "投票結果", value: yes + " 賛成 / " + no + " 反対 / 対象 " + total + "人" },
        { name: "最終判断", value: "管理者が承認した場合のみBANします。" }
      ).setFooter({ text: "ban-request:" + requestId }).setTimestamp();
    await interaction.update({ content: "管理補佐の審査が終了しました。管理者の最終判断へ進みます。", embeds: [summary], components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("aevban:final:approve:" + requestId).setLabel("最終承認してBAN").setStyle(ButtonStyle.Danger),
      new ButtonBuilder().setCustomId("aevban:final:reject:" + requestId).setLabel("却下・BANしない").setStyle(ButtonStyle.Secondary)
    )] });
  }

  async function adminFinalDecision(interaction, requestId, decision) {
    if (!isAdmin(interaction)) {
      await interaction.reply({ content: "BANの最終判断はサーバー管理者だけが行えます。", flags: MessageFlags.Ephemeral }); return;
    }
    const { data: request, error } = await db.from("aev_discord_ban_requests")
      .select("*").eq("id", requestId).eq("guild_id", interaction.guildId).maybeSingle();
    if (error) throw error;
    if (!request || request.status !== "pending") {
      await interaction.reply({ content: "このBAN審査は既に終了しています。", flags: MessageFlags.Ephemeral }); return;
    }
    if (request.assistant_review_status === "pending") {
      await interaction.reply({ content: "管理補佐の審査がまだ完了していません。", flags: MessageFlags.Ephemeral }); return;
    }
    if (decision === "reject") {
      const { data: rejected, error: rejectError } = await db.from("aev_discord_ban_requests")
        .update({ status: "rejected", admin_decision: "reject", admin_decided_by: interaction.user.id,
          admin_decided_at: new Date().toISOString(), decided_at: new Date().toISOString() })
        .eq("id", requestId).eq("status", "pending").select("id").maybeSingle();
      if (rejectError) throw rejectError;
      if (!rejected) {
        await interaction.update({ content: "別の処理で審査が終了しました。", embeds: [], components: [] }); return;
      }
      await audit(interaction.guildId, interaction.user.id, "admin_rejected_ban", request.user_id, { request_id: requestId });
      await interaction.update({ content: "管理者がBANを却下しました。BANは実行されません。", embeds: [], components: [] });
      return;
    }
    const { data: claimed, error: claimError } = await db.from("aev_discord_ban_requests")
      .update({ status: "approved", admin_decision: "approve", admin_decided_by: interaction.user.id,
        admin_decided_at: new Date().toISOString(), decided_at: new Date().toISOString() })
      .eq("id", requestId).eq("status", "pending").select("id").maybeSingle();
    if (claimError) throw claimError;
    if (!claimed) {
      await interaction.update({ content: "別の処理で審査が終了しました。", embeds: [], components: [] }); return;
    }
    try {
      const target = await interaction.guild.members.fetch(request.user_id).catch(() => null);
      const { data: guildConfig } = await db.from("aev_discord_guild_settings")
        .select("admin_role_ids").eq("guild_id", interaction.guildId).maybeSingle();
      if (target?.permissions.has(PermissionFlagsBits.Administrator) ||
          target?.roles.cache.some(r => (guildConfig?.admin_role_ids ?? []).includes(r.id)) ||
          request.user_id === interaction.guild.ownerId || request.user_id === client.user.id) {
        throw new Error("対象者は管理者またはBotのためBANできません。");
      }
      await interaction.guild.members.ban(request.user_id, { reason: "管理者最終承認済みBAN：" + request.reason });
      const { error: blacklistError } = await db.from("aev_discord_blacklist").upsert({
        guild_id: interaction.guildId, user_id: request.user_id, username: request.username,
        reason: request.reason, banned_by: client.user.id
      }, { onConflict: "guild_id,user_id" });
      if (blacklistError) throw blacklistError;
      await db.from("aev_discord_ban_requests").update({ status: "executed", executed_at: new Date().toISOString() }).eq("id", requestId);
      await audit(interaction.guildId, interaction.user.id, "admin_approved_ban_executed", request.user_id, { request_id: requestId });
      await interaction.update({ content: "管理者の最終承認を確認しました。BANとブラックリスト登録を実行しました。", embeds: [], components: [] });
    } catch (banError) {
      await db.from("aev_discord_ban_requests").update({ status: "failed", execution_error: String(banError.message).slice(0, 500) }).eq("id", requestId);
      await interaction.update({ content: "管理者は承認しましたが、DiscordのBAN処理に失敗しました：" + banError.message, embeds: [], components: [] });
    }
  }

  async function handle(interaction) {
    if (interaction.isButton() && interaction.customId.startsWith("aevban:")) {
      const parts = interaction.customId.split(":");
      const decision = parts[2] === "approve" ? "approve" : "reject";
      if (parts[1] === "assistant") await assistantVote(interaction, parts[3], decision);
      else if (parts[1] === "final") await adminFinalDecision(interaction, parts[3], decision);
      else await interaction.reply({ content: "審査ボタンが無効です。", flags: MessageFlags.Ephemeral });
      return true;
    }
    return false;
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

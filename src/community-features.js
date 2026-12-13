import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, EmbedBuilder, ModalBuilder,
  PermissionFlagsBits, TextInputBuilder, TextInputStyle, ChannelType, MessageFlags
} from "discord.js";

const rolePlans = new Map();
const RULES_DEFAULT = [
  "1. 他のメンバーを尊重し、礼儀を守ってください。",
  "2. 暴言・嫌がらせ・差別的な発言は禁止です。",
  "3. スパム、無断宣伝、荒らし行為は禁止です。",
  "4. 個人情報や他人のプライバシーを投稿しないでください。",
  "5. スタッフの案内とDiscordの利用規約に従ってください。"
].join("\n");

const hasRole = (member, ids = []) => {
  const roles = member?.roles;
  if (Array.isArray(roles)) return roles.some(id => ids.includes(id));
  return roles?.cache?.some(role => ids.includes(role.id)) ?? false;
};
const isAdmin = interaction => interaction.guild?.ownerId === interaction.user.id ||
  interaction.memberPermissions?.has(PermissionFlagsBits.Administrator);

function slug(value) {
  return value.toLowerCase().replace(/[^a-z0-9\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Han}-]/gu, "-")
    .replace(/-+/g, "-").replace(/^-|-$/g, "").slice(0, 45) || "user";
}

export function createCommunityFeatures({ db, audit, saveResource }) {
  async function ensureTicketCategory(guild, settings) {
    if (settings.ticket_category_id) {
      const cached = guild.channels.cache.get(settings.ticket_category_id);
      if (cached?.type === ChannelType.GuildCategory) return cached;
    }
    const staff = (settings.staff_role_ids ?? []).filter(id => guild.roles.cache.has(id));
    const bot = await guild.members.fetchMe();
    const overwrites = [
      { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      ...staff.map(id => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
      { id: bot.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ManageChannels, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }
    ];
    const category = await guild.channels.create({
      name: "🎫 TICKETS", type: ChannelType.GuildCategory,
      permissionOverwrites: overwrites, reason: "AevServerManager ticket system"
    });
    await db.from("aev_discord_guild_settings").update({ ticket_category_id: category.id }).eq("guild_id", guild.id);
    return category;
  }

  async function publishTicketPanel(guild, settings) {
    let channel = settings.ticket_panel_channel_id ? guild.channels.cache.get(settings.ticket_panel_channel_id) : null;
    if (!channel?.isTextBased()) {
      channel = guild.channels.cache.find(c => c.type === ChannelType.GuildText && c.name === "お問い合わせ");
    }
    if (!channel?.isTextBased()) return null;
    const recent = await channel.messages.fetch({ limit: 20 }).catch(() => null);
    if (recent?.some(m => m.author.id === guild.client.user.id && m.embeds[0]?.footer?.text === "AevServerManager ticket panel")) return channel;
    const embed = new EmbedBuilder().setColor(0x5865f2).setTitle("お問い合わせ・サポート")
      .setDescription("スタッフへの相談や問い合わせはこちらからチケットを作成してください。内容は作成者とスタッフだけに表示されます。")
      .setFooter({ text: "AevServerManager ticket panel" });
    await channel.send({ embeds: [embed], components: [
      new ActionRowBuilder().addComponents(new ButtonBuilder().setCustomId("aevticket:create")
        .setLabel("チケットを作成").setStyle(ButtonStyle.Primary))
    ] });
    await db.from("aev_discord_guild_settings").update({ ticket_panel_channel_id: channel.id }).eq("guild_id", guild.id);
    return channel;
  }

  async function setupOnboarding(guild, settings) {
    if (!settings?.onboarding_enabled || !settings.pending_role_id) return;
    const pending = guild.roles.cache.get(settings.pending_role_id);
    const rules = settings.rules_channel_id ? guild.channels.cache.get(settings.rules_channel_id) : null;
    if (!pending || !rules) return;
    for (const channel of guild.channels.cache.values()) {
      if (channel.id === rules.id || channel.type === ChannelType.GuildCategory && channel.id === rules.parentId) continue;
      if (channel.isTextBased() || channel.type === ChannelType.GuildVoice || channel.type === ChannelType.GuildCategory) {
        await channel.permissionOverwrites.edit(pending, { ViewChannel: false }).catch(error =>
          console.warn("Could not gate channel", channel.id, error.message));
      }
    }
    await rules.permissionOverwrites.edit(pending, {
      ViewChannel: true, ReadMessageHistory: true, SendMessages: false
    }).catch(() => {});
  }

  async function onMemberJoin(member) {
    const { data: settings, error } = await db.from("aev_discord_guild_settings")
      .select("*").eq("guild_id", member.guild.id).maybeSingle();
    if (error || !settings?.onboarding_enabled || !settings.pending_role_id) return;
    const pending = member.guild.roles.cache.get(settings.pending_role_id);
    if (!pending) return;
    await setupOnboarding(member.guild, settings);
    await member.roles.add(pending, "新規参加者：ルール確認待ち");
    const rules = settings.rules_channel_id ? member.guild.channels.cache.get(settings.rules_channel_id) : null;
    if (rules?.isTextBased()) {
      const embed = new EmbedBuilder().setColor(0xf1c40f).setTitle("サーバー参加手続き")
        .setDescription("サーバールールを最後まで読み、内容に同意できる場合は下のボタンを押してください。\n\n" + (settings.rules_text || RULES_DEFAULT))
        .setFooter({ text: "同意するとメンバーロールが付与され、通常チャンネルを利用できます。" });
      await rules.send({ content: `ようこそ <@${member.id}> さん。ルール確認をお願いします。`, embeds: [embed],
        components: [new ActionRowBuilder().addComponents(new ButtonBuilder()
          .setCustomId("aevonboarding:accept").setLabel("ルールを読み、同意する").setStyle(ButtonStyle.Success))],
        allowedMentions: { users: [member.id] } });
    }
    await audit(member.guild.id, null, "member_joined_pending", member.id, {});
  }

  async function acceptRules(interaction) {
    const { data: settings, error } = await db.from("aev_discord_guild_settings")
      .select("*").eq("guild_id", interaction.guildId).maybeSingle();
    if (error) throw error;
    const member = await interaction.guild.members.fetch(interaction.user.id);
    const pending = settings?.pending_role_id && interaction.guild.roles.cache.get(settings.pending_role_id);
    const verified = settings?.member_role_id && interaction.guild.roles.cache.get(settings.member_role_id);
    if (!pending || !verified) {
      await interaction.reply({ content: "参加設定が未完了です。管理者にお知らせください。", flags: MessageFlags.Ephemeral });
      return;
    }
    if (!member.roles.cache.has(pending.id)) {
      await interaction.reply({ content: "ルール確認待ちの状態ではありません。", flags: MessageFlags.Ephemeral });
      return;
    }
    await member.roles.remove(pending, "ルール同意済み");
    await member.roles.add(verified, "ルール同意済み");
    await audit(interaction.guildId, null, "member_accepted_rules", member.id, {});
    await interaction.reply({ content: "承認されました。サーバーを利用できます。", flags: MessageFlags.Ephemeral });
  }

  async function openTicket(interaction) {
    const { data: settings, error } = await db.from("aev_discord_guild_settings")
      .select("*").eq("guild_id", interaction.guildId).maybeSingle();
    if (error) throw error;
    if (!settings?.setup_completed) {
      await interaction.reply({ content: "サーバーの初期設定が完了していません。", flags: MessageFlags.Ephemeral });
      return;
    }
    const { count, error: countError } = await db.from("aev_discord_tickets")
      .select("id", { count: "exact", head: true })
      .eq("guild_id", interaction.guildId).eq("user_id", interaction.user.id).eq("status", "open");
    if (countError) throw countError;
    if ((count ?? 0) >= 1) {
      await interaction.reply({ content: "未終了のチケットがあります。そちらで続けてください。", flags: MessageFlags.Ephemeral });
      return;
    }
    const modal = new ModalBuilder().setCustomId("aevticket:subject").setTitle("問い合わせチケット作成");
    modal.addComponents(new ActionRowBuilder().addComponents(new TextInputBuilder()
      .setCustomId("subject").setLabel("問い合わせ内容・件名").setStyle(TextInputStyle.Paragraph)
      .setPlaceholder("困っていることを具体的に入力してください").setRequired(true).setMaxLength(800)));
    await interaction.showModal(modal);
  }

  async function submitTicket(interaction) {
    const subject = interaction.fields.getTextInputValue("subject").trim();
    const { data: settings, error } = await db.from("aev_discord_guild_settings")
      .select("*").eq("guild_id", interaction.guildId).maybeSingle();
    if (error) throw error;
    const category = await ensureTicketCategory(interaction.guild, settings ?? {});
    const staffIds = (settings?.staff_role_ids ?? []).filter(id => interaction.guild.roles.cache.has(id));
    const bot = await interaction.guild.members.fetchMe();
    const overwrites = [
      { id: interaction.guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
      { id: interaction.user.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.AttachFiles, PermissionFlagsBits.EmbedLinks] },
      ...staffIds.map(id => ({ id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] })),
      { id: bot.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.ManageChannels] }
    ];
    const channel = await interaction.guild.channels.create({
      name: `ticket-${slug(interaction.user.username)}`, type: ChannelType.GuildText,
      parent: category.id, permissionOverwrites: overwrites, reason: "Private support ticket"
    });
    const { error: insertError } = await db.from("aev_discord_tickets").insert({
      guild_id: interaction.guildId, user_id: interaction.user.id,
      username: interaction.user.tag, channel_id: channel.id, subject
    });
    if (insertError) {
      await channel.delete("Ticket DB insert failed").catch(() => {});
      throw insertError;
    }
    await channel.send({
      content: `<@${interaction.user.id}> ${staffIds.map(id => `<@&${id}>`).join(" ")}`,
      embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle("問い合わせチケット")
        .setDescription(subject).addFields({ name: "作成者", value: `<@${interaction.user.id}>` })
        .setFooter({ text: "スタッフが確認するまで、このチャンネルでお待ちください。" })],
      components: [new ActionRowBuilder().addComponents(new ButtonBuilder()
        .setCustomId("aevticket:close").setLabel("チケットを終了").setStyle(ButtonStyle.Danger))],
      allowedMentions: { users: [interaction.user.id], roles: staffIds }
    });
    await audit(interaction.guildId, interaction.user.id, "ticket_created", interaction.user.id, { channel_id: channel.id });
    await interaction.reply({ content: `チケットを作成しました：<#${channel.id}>`, flags: MessageFlags.Ephemeral });
  }

  async function closeTicket(interaction) {
    const { data: ticket, error } = await db.from("aev_discord_tickets")
      .select("*").eq("guild_id", interaction.guildId).eq("channel_id", interaction.channelId)
      .eq("status", "open").maybeSingle();
    if (error) throw error;
    if (!ticket) {
      await interaction.reply({ content: "このチケットは既に終了しています。", flags: MessageFlags.Ephemeral });
      return;
    }
    const { data: settings } = await db.from("aev_discord_guild_settings")
      .select("staff_role_ids").eq("guild_id", interaction.guildId).maybeSingle();
    const staff = hasRole(interaction.member, settings?.staff_role_ids ?? []);
    if (ticket.user_id !== interaction.user.id && !staff && !isAdmin(interaction)) {
      await interaction.reply({ content: "作成者またはスタッフのみ終了できます。", flags: MessageFlags.Ephemeral });
      return;
    }
    await db.from("aev_discord_tickets").update({
      status: "closed", closed_at: new Date().toISOString(), closed_by: interaction.user.id
    }).eq("id", ticket.id);
    await interaction.channel.permissionOverwrites.edit(ticket.user_id, { SendMessages: false });
    await interaction.channel.setName(`closed-${interaction.channel.name}`.slice(0, 95));
    await interaction.reply({ content: `チケットを終了しました（操作：<@${interaction.user.id}>）。`, allowedMentions: { users: [interaction.user.id] } });
    await audit(interaction.guildId, interaction.user.id, "ticket_closed", ticket.user_id, { channel_id: interaction.channelId });
  }

  function analyzeRoles(guild) {
    const existing = [...guild.roles.cache.values()].filter(r => r.id !== guild.id && !r.managed);
    const normalized = existing.map(r => r.name.toLowerCase());
    const candidates = [
      { key: "member", name: "メンバー", color: 0x5865f2, permissions: [], reason: "承認済みメンバーを識別する基本ロール" },
      { key: "staff", name: "管理スタッフ", color: 0xe67e22, permissions: [PermissionFlagsBits.ManageMessages], reason: "問い合わせ・運営対応を行うスタッフ用" },
      { key: "moderator", name: "モデレーター", color: 0x3498db, permissions: [PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.ManageMessages], reason: "チャット管理とタイムアウト対応用" },
      { key: "notify", name: "お知らせ通知", color: 0x2ecc71, permissions: [], reason: "告知通知を希望するメンバー用" }
    ];
    const gameCatalog = [
      { name: "Fortnite", terms: ["fortnite", "フォートナイト"] },
      { name: "Minecraft", terms: ["minecraft", "マインクラフト"] },
      { name: "原神", terms: ["原神", "genshin"] },
      { name: "Apex Legends", terms: ["apex", "エーペックス"] },
      { name: "VALORANT", terms: ["valorant", "ヴァロラント"] }
    ];
    const discovered = [...guild.channels.cache.values()].map(c => c.name.toLowerCase()).join(" ");
    const games = gameCatalog.filter(game => game.terms.some(term => discovered.includes(term)))
      .map(game => game.name);
    for (const game of games) candidates.push({
      key: `game:${game}`, name: game, color: 0x9b59b6, permissions: [],
      reason: `既存チャンネルから検出した ${game} の参加者ロール`
    });
    const missing = candidates.filter(x => !normalized.some(n => n === x.name.toLowerCase() || n.includes(x.name.toLowerCase())));
    return { existing, missing, games, candidates };
  }

  async function showRoleReview(interaction) {
    if (!isAdmin(interaction)) {
      await interaction.reply({ content: "サーバー管理者のみ実行できます。", flags: MessageFlags.Ephemeral });
      return;
    }
    const plan = analyzeRoles(interaction.guild);
    const key = `${interaction.guildId}:${interaction.user.id}`;
    rolePlans.set(key, plan);
    const description = plan.missing.length
      ? plan.missing.map(r => `• **${r.name}** — ${r.reason}`).join("\n")
      : "基本ロールは揃っています。追加作成は不要です。";
    const embed = new EmbedBuilder().setColor(0x5865f2).setTitle("ロール構成の診断結果")
      .setDescription(description)
      .addFields(
        { name: "既存ロール", value: String(plan.existing.length), inline: true },
        { name: "不足候補", value: String(plan.missing.length), inline: true },
        { name: "チャンネルから検出したゲーム", value: plan.games.join("、") || "なし" }
      )
      .setFooter({ text: "既存ロールの権限・位置は変更しません。承認した不足ロールのみ作成します。" });
    await interaction.reply({ embeds: [embed], components: [new ActionRowBuilder().addComponents(
      new ButtonBuilder().setCustomId("aevrole:apply").setLabel("提案を承認して反映").setStyle(ButtonStyle.Success),
      new ButtonBuilder().setCustomId("aevrole:cancel").setLabel("今回は反映しない").setStyle(ButtonStyle.Secondary)
    )], flags: MessageFlags.Ephemeral });
  }

  async function applyRoleReview(interaction, approve) {
    if (!isAdmin(interaction)) {
      await interaction.reply({ content: "サーバー管理者のみ実行できます。", flags: MessageFlags.Ephemeral });
      return;
    }
    const key = `${interaction.guildId}:${interaction.user.id}`;
    const plan = rolePlans.get(key);
    if (!plan) {
      await interaction.reply({ content: "診断セッションが終了しました。/role-review を再実行してください。", flags: MessageFlags.Ephemeral });
      return;
    }
    if (!approve) {
      rolePlans.delete(key);
      await interaction.update({ content: "提案をキャンセルしました。サーバーは変更していません。", embeds: [], components: [] });
      return;
    }
    const bot = await interaction.guild.members.fetchMe();
    const created = [];
    const createdIds = [];
    for (const role of plan.missing) {
      if (interaction.guild.roles.cache.some(r => r.name === role.name)) continue;
      if (!bot.permissions.has(PermissionFlagsBits.ManageRoles)) throw new Error("Botにロール管理権限がありません");
      const createdRole = await interaction.guild.roles.create({
        name: role.name, color: role.color, permissions: role.permissions,
        reason: "Administrator approved AevServerManager role recommendation"
      });
      created.push(createdRole.name);
      createdIds.push({ name: createdRole.name, id: createdRole.id });
      await saveResource(interaction.guildId, "role", `recommended:${role.key}`, createdRole.id);
    }
    if (createdIds.length) {
      const { data: settings } = await db.from("aev_discord_guild_settings")
        .select("staff_role_ids").eq("guild_id", interaction.guildId).maybeSingle();
      const staffIds = [...(settings?.staff_role_ids ?? [])];
      const memberId = createdIds.find(r => r.name === "メンバー")?.id;
      for (const role of createdIds) if (["管理スタッフ", "モデレーター"].includes(role.name)) staffIds.push(role.id);
      await db.from("aev_discord_guild_settings").update({
        staff_role_ids: [...new Set(staffIds)],
        ...(memberId ? { member_role_id: memberId } : {})
      }).eq("guild_id", interaction.guildId);
    }
    rolePlans.delete(key);
    await audit(interaction.guildId, interaction.user.id, "role_recommendations_applied", null, { created });
    await interaction.update({ content: created.length ? `承認されたロールを作成しました：${created.join("、")}` : "作成が必要なロールはありませんでした。", embeds: [], components: [] });
  }

  async function handle(interaction) {
    if (interaction.isModalSubmit() && interaction.customId === "aevticket:subject") {
      await submitTicket(interaction); return true;
    }
    if (interaction.isButton() && interaction.customId === "aevonboarding:accept") {
      await acceptRules(interaction); return true;
    }
    if (interaction.isButton() && interaction.customId === "aevticket:create") {
      await openTicket(interaction); return true;
    }
    if (interaction.isButton() && interaction.customId === "aevticket:close") {
      await closeTicket(interaction); return true;
    }
    if (interaction.isButton() && interaction.customId.startsWith("aevrole:")) {
      await applyRoleReview(interaction, interaction.customId === "aevrole:apply"); return true;
    }
    return false;
  }

  return { onMemberJoin, handle, publishTicketPanel, setupOnboarding, showRoleReview };
}

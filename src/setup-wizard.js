import {
  ActionRowBuilder, ButtonBuilder, ButtonStyle, ChannelType, EmbedBuilder,
  ModalBuilder, PermissionFlagsBits, StringSelectMenuBuilder, TextInputBuilder,
  TextInputStyle, MessageFlags
} from "discord.js";

const sessions = new Map();

const TEMPLATES = {
  game: { label: "ゲームコミュニティ", channels: ["info", "community", "support", "staff", "voice"], roles: ["member", "staff", "moderator", "games", "notify"] },
  friends: { label: "友人向け", channels: ["info", "community", "voice"], roles: ["member", "games"] },
  creator: { label: "配信者・ファン", channels: ["info", "community", "support", "staff", "voice"], roles: ["member", "staff", "moderator", "notify"] },
  study: { label: "学習・作業", channels: ["info", "community", "support", "staff", "voice"], roles: ["member", "staff", "moderator"] },
  custom: { label: "カスタム", channels: ["info", "community"], roles: ["member", "staff"] }
};
const CHANNELS = {
  info: { label: "案内", category: "📌 INFORMATION", text: ["お知らせ", "ルール", "イベント情報", "よくある質問"] },
  community: { label: "交流", category: "💬 COMMUNITY", text: ["雑談", "ゲーム募集", "画像・動画", "botコマンド"] },
  support: { label: "サポート", category: "📩 SUPPORT", text: ["お問い合わせ", "通報"] },
  staff: { label: "スタッフ専用", category: "🔐 STAFF ONLY", text: ["管理ログ", "スタッフ連絡", "AI確認待ち"] },
  voice: { label: "ボイス", category: "🔊 VOICE", voice: ["一般ボイス", "ゲームボイス1", "ゲームボイス2"] }
};
const ROLE_DEFS = {
  member: { name: "メンバー", color: 0x5865f2, permissions: [] },
  staff: { name: "管理スタッフ", color: 0xe67e22, permissions: [PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.ManageMessages] },
  moderator: { name: "モデレーター", color: 0x3498db, permissions: [PermissionFlagsBits.ModerateMembers, PermissionFlagsBits.ManageMessages] },
  notify: { name: "お知らせ通知", color: 0x2ecc71, permissions: [] },
  games: { name: "ゲーム参加者", color: 0x9b59b6, permissions: [] }
};

function sessionKey(guildId, userId) { return `${guildId}:${userId}`; }
function baseSession() {
  return { page: "template", template: "game", channels: [...TEMPLATES.game.channels],
    roles: [...TEMPLATES.game.roles], extraChannels: [], gameRoles: [], ai: false, memberAccess: "standard" };
}
function button(id, label, style = ButtonStyle.Secondary) {
  return new ButtonBuilder().setCustomId(id).setLabel(label).setStyle(style);
}
function select(id, placeholder, options, min = 0, max = options.length) {
  return new StringSelectMenuBuilder().setCustomId(id).setPlaceholder(placeholder)
    .setMinValues(min).setMaxValues(max).addOptions(options);
}
function pageEmbed(state) {
  const title = { template: "① サーバーの種類", channels: "② チャンネル構成", roles: "③ ロール構成", options: "④ 権限・安全設定", preview: "⑤ 最終確認" }[state.page];
  return new EmbedBuilder().setColor(0x5865f2).setTitle("AevServerManager｜サーバー構築ウィザード")
    .setDescription(title + "\n設定を選択してください。設定は確定前なら何度でも変更できます。");
}
function render(state, key) {
  const rows = [];
  if (state.page === "template") {
    rows.push(new ActionRowBuilder().addComponents(select("aevsetup:template", "サーバーの種類を選択", Object.entries(TEMPLATES).map(([value, x]) => ({ label: x.label, value, default: value === state.template })), 1, 1)));
    rows.push(new ActionRowBuilder().addComponents(button("aevsetup:channels", "チャンネル設定へ", ButtonStyle.Primary)));
  } else if (state.page === "channels") {
    rows.push(new ActionRowBuilder().addComponents(select("aevsetup:channels-select", "作成するカテゴリーを選択", Object.entries(CHANNELS).map(([value, x]) => ({ label: x.label, value, default: state.channels.includes(value) })), 1, 5)));
    rows.push(new ActionRowBuilder().addComponents(button("aevsetup:extra-channels", "チャンネル名を追加・編集"), button("aevsetup:roles", "次へ：ロール", ButtonStyle.Primary), button("aevsetup:back-template", "戻る")));
  } else if (state.page === "roles") {
    rows.push(new ActionRowBuilder().addComponents(select("aevsetup:roles-select", "作成するロールを選択", Object.entries(ROLE_DEFS).map(([value, x]) => ({ label: x.name, value, default: state.roles.includes(value) })), 1, 5)));
    rows.push(new ActionRowBuilder().addComponents(button("aevsetup:game-roles", "ゲーム別ロールを設定"), button("aevsetup:options", "次へ：権限", ButtonStyle.Primary), button("aevsetup:back-channels", "戻る")));
  } else if (state.page === "options") {
    rows.push(new ActionRowBuilder().addComponents(select("aevsetup:member-access", "新規メンバーの閲覧範囲", [
      { label: "標準：案内・交流を閲覧可能", value: "standard", default: state.memberAccess === "standard" },
      { label: "制限：案内のみ閲覧可能", value: "restricted", default: state.memberAccess === "restricted" }
    ], 1, 1)));
    rows.push(new ActionRowBuilder().addComponents(select("aevsetup:ai", "AIテキスト監視", [
      { label: "無効（後から有効化可能）", value: "off", default: !state.ai },
      { label: "有効（投稿本文をAI APIで確認）", value: "on", default: state.ai }
    ], 1, 1)));
    rows.push(new ActionRowBuilder().addComponents(button("aevsetup:preview", "設定内容を確認", ButtonStyle.Primary), button("aevsetup:back-roles", "戻る")));
  } else if (state.page === "preview") {
    const channelNames = state.channels.map(k => CHANNELS[k].label).join("、") || "なし";
    const roleNames = state.roles.map(k => ROLE_DEFS[k].name).concat(state.gameRoles).join("、") || "なし";
    const extra = state.extraChannels.length ? state.extraChannels.join("、") : "なし";
    return { embeds: [pageEmbed(state).addFields(
      { name: "テンプレート", value: TEMPLATES[state.template].label, inline: true },
      { name: "カテゴリー", value: channelNames },
      { name: "追加チャンネル（交流）", value: extra },
      { name: "ロール", value: roleNames },
      { name: "新規メンバー", value: state.memberAccess === "restricted" ? "案内のみ" : "案内・交流", inline: true },
      { name: "AI監視", value: state.ai ? "有効（スタッフ確認制）" : "無効", inline: true }
    ).setFooter({ text: "確定するとDiscord上に作成します。既存のチャンネル・ロールは削除しません。" })],
    components: [new ActionRowBuilder().addComponents(button("aevsetup:confirm", "この内容で構築開始", ButtonStyle.Success), button("aevsetup:back-options", "設定に戻る"))] };
  }
  const descriptions = {
    template: "用途に近いテンプレートを選択します。選択後も各項目を変更できます。",
    channels: "必要なカテゴリーを選択できます。チャンネル名の追加も可能です。",
    roles: "必要なロールを選択します。管理者権限ロールは安全のため自動作成しません。",
    options: "新規メンバーの初期閲覧範囲とAI監視の設定です。AI監視は投稿本文が外部APIに送信されるため、参加者への事前告知が必要です。"
  };
  return { embeds: [pageEmbed(state).setDescription(pageEmbed(state).data.description + "\n" + descriptions[state.page])], components: rows };
}

async function ensureRole(guild, definition) {
  let role = guild.roles.cache.find(r => r.name === definition.name);
  if (!role) role = await guild.roles.create({
    name: definition.name, color: definition.color, permissions: definition.permissions,
    reason: "AevServerManager configured server setup"
  });
  return role;
}
async function ensureCategory(guild, name, overwrites = [], botMember = null) {
  const privateExpected = overwrites.some(x => x.id === guild.roles.everyone.id &&
    (x.deny ?? []).includes(PermissionFlagsBits.ViewChannel));
  const safe = guild.channels.cache.find(c => {
    if (c.type !== ChannelType.GuildCategory || c.name !== name) return false;
    if (privateExpected && !c.permissionOverwrites.cache.get(guild.roles.everyone.id)?.deny.has(PermissionFlagsBits.ViewChannel)) return false;
    // Do not reuse a pre-existing category that the bot cannot view/manage.
    // This prevents Missing Access when applying permission overwrites later.
    if (botMember) {
      const permissions = c.permissionsFor(botMember);
      if (!permissions?.has(PermissionFlagsBits.ViewChannel) ||
          !permissions?.has(PermissionFlagsBits.ManageChannels)) return false;
    }
    return true;
  });
  if (safe) return safe;
  let candidate = name, suffix = 1;
  while (guild.channels.cache.some(c => c.name === candidate)) candidate = `${name}-管理${suffix++}`;
  return guild.channels.create({ name: candidate, type: ChannelType.GuildCategory,
    permissionOverwrites: overwrites, reason: "AevServerManager setup" });
}
async function ensureChannel(guild, name, type, parent, overwrites) {
  const everyoneId = guild.roles.everyone.id;
  const privateExpected = overwrites.some(x => x.id === everyoneId &&
    (x.deny ?? []).includes(PermissionFlagsBits.ViewChannel));
  const safe = guild.channels.cache.find(c => c.name === name && c.type === type && c.parentId === parent.id &&
    (!privateExpected || c.permissionOverwrites.cache.get(everyoneId)?.deny.has(PermissionFlagsBits.ViewChannel)));
  if (safe) return safe;
  let candidate = name, suffix = 1;
  while (guild.channels.cache.some(c => c.name === candidate)) candidate = `${name}-管理${suffix++}`;
  return guild.channels.create({ name: candidate, type, parent: parent.id, permissionOverwrites: overwrites,
    reason: "AevServerManager setup" });
}

export function createSetupWizard({ db, audit, saveResource }) {
  async function start(interaction) {
    const key = sessionKey(interaction.guildId, interaction.user.id);
    const state = baseSession();
    sessions.set(key, state);
    await interaction.reply({ ...render(state, key), flags: MessageFlags.Ephemeral });
  }

  async function handle(interaction) {
    if (!interaction.customId?.startsWith("aevsetup:") || !interaction.guild) return false;
    const key = sessionKey(interaction.guildId, interaction.user.id);
    const state = sessions.get(key);
    if (!state) {
      await interaction.reply({ content: "設定セッションが終了しました。管理者が /setup をもう一度実行してください。", flags: MessageFlags.Ephemeral });
      return true;
    }
    const id = interaction.customId.slice("aevsetup:".length);
    if (id === "template" && interaction.isStringSelectMenu()) {
      state.template = interaction.values[0];
      state.channels = [...TEMPLATES[state.template].channels];
      state.roles = [...TEMPLATES[state.template].roles];
      state.page = "channels";
    } else if (id === "channels-select" && interaction.isStringSelectMenu()) {
      state.channels = interaction.values;
    } else if (id === "roles-select" && interaction.isStringSelectMenu()) {
      state.roles = interaction.values;
    } else if (id === "member-access" && interaction.isStringSelectMenu()) {
      state.memberAccess = interaction.values[0];
    } else if (id === "ai" && interaction.isStringSelectMenu()) {
      state.ai = interaction.values[0] === "on";
    } else if (id === "extra-channels" || id === "game-roles") {
      const modal = new ModalBuilder().setCustomId(`aevsetup-modal:${id}`).setTitle(id === "extra-channels" ? "追加チャンネル" : "ゲーム別ロール");
      const input = new TextInputBuilder().setCustomId("names").setLabel("名前を1行に1つ入力（最大8件）")
        .setStyle(TextInputStyle.Paragraph).setRequired(false).setMaxLength(800)
        .setPlaceholder("Fortnite\nMinecraft\n原神");
      modal.addComponents(new ActionRowBuilder().addComponents(input));
      await interaction.showModal(modal);
      return true;
    } else if (id === "channels") state.page = "channels";
    else if (id === "roles") state.page = "roles";
    else if (id === "options") state.page = "options";
    else if (id === "preview") state.page = "preview";
    else if (id === "back-template") state.page = "template";
    else if (id === "back-channels") state.page = "channels";
    else if (id === "back-roles") state.page = "roles";
    else if (id === "back-options") state.page = "options";
    else if (id === "confirm") {
      await interaction.deferUpdate();
      await interaction.editReply({ content: "構築中です。チャンネル・ロールを作成しています…", embeds: [], components: [] });
      try {
        const guild = interaction.guild;
        const botMember = await guild.members.fetchMe();
        const roles = {};
        for (const roleKey of state.roles) roles[roleKey] = await ensureRole(guild, ROLE_DEFS[roleKey]);
        for (const gameName of state.gameRoles) {
          const name = gameName.slice(0, 90);
          if (name && !guild.roles.cache.some(r => r.name === name)) {
            const role = await guild.roles.create({ name, color: 0x8e44ad, reason: "AevServerManager game role" });
            roles[`game:${name}`] = role;
          }
        }

        // Resolve the standard roles and administrator roles before creating channels.
        const memberRole = roles.member ?? await ensureRole(guild, ROLE_DEFS.member);
        roles.member = memberRole;
        const staffRole = roles.staff ?? roles.moderator ?? await ensureRole(guild, ROLE_DEFS.staff);
        roles.staff = staffRole;
        const { data: priorSettings } = await db.from("aev_discord_guild_settings")
          .select("admin_role_ids,staff_role_ids").eq("guild_id", guild.id).maybeSingle();
        const adminRoleIds = new Set(priorSettings?.admin_role_ids ?? []);
        const adminRoles = guild.roles.cache.filter(role =>
          role.permissions.has(PermissionFlagsBits.Administrator) || adminRoleIds.has(role.id));

        let assistantRole = guild.roles.cache.find(r => r.name === "管理補佐");
        if (!assistantRole) {
          assistantRole = await guild.roles.create({
            name: "管理補佐", color: 0x5865f2, permissions: [],
            reason: "AevServerManager command guide hierarchy"
          });
        }
        if (assistantRole.permissions.bitfield !== 0n) {
          throw new Error("既存の「管理補佐」ロールに権限が設定されています。権限を0にしてから再実行してください。");
        }
        const botChannelAccess = {
          id: botMember.id,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks,
            PermissionFlagsBits.ManageChannels]
        };
        const staffChannelAccess = {
          id: staffRole.id,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.Connect]
        };
        const adminChannelAccess = [...adminRoles].map(role => ({
          id: role.id,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.Connect]
        }));
        const staffOverwrites = [
          { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] },
          staffChannelAccess,
          ...adminChannelAccess,
          botChannelAccess
        ];
        const permissionProfiles = {
          info: [
            { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] },
            { id: memberRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory] },
            { id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] },
            ...adminChannelAccess, botChannelAccess
          ],
          community: [
            state.memberAccess === "restricted"
              ? { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel] }
              : { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages] },
            { id: memberRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages] },
            { id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages] },
            ...adminChannelAccess, botChannelAccess
          ],
          support: [
            { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages] },
            { id: memberRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages] },
            { id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.SendMessages] },
            ...adminChannelAccess, botChannelAccess
          ],
          staff: staffOverwrites,
          voice: [
            state.memberAccess === "restricted"
              ? { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] }
              : { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
            { id: memberRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
            { id: staffRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.Connect] },
            ...adminChannelAccess, botChannelAccess
          ]
        };
        const created = [];
        for (const channelKey of state.channels) {
          const definition = CHANNELS[channelKey];
          if (!definition) continue;
          const overwrites = permissionProfiles[channelKey] ?? [];
          const parent = await ensureCategory(guild, definition.category, overwrites, botMember);
          // Rebuild permissions on reused categories as well as newly created ones.
          await parent.permissionOverwrites.set(overwrites);
          for (const name of definition.text ?? []) {
            const channelOverwrites = channelKey === "staff" || name === "通報"
              ? staffOverwrites : overwrites;
            const channel = await ensureChannel(guild, name, ChannelType.GuildText, parent, channelOverwrites);
            await channel.permissionOverwrites.set(channelOverwrites);
            created.push(channel);
          }
          for (const name of definition.voice ?? []) {
            const channel = await ensureChannel(guild, name, ChannelType.GuildVoice, parent, overwrites);
            await channel.permissionOverwrites.set(overwrites);
            created.push(channel);
          }
        }
        if (state.extraChannels.length) {
          const extraOverwrites = permissionProfiles.community;
          const parent = await ensureCategory(guild, CHANNELS.community.category, extraOverwrites, botMember);
          await parent.permissionOverwrites.set(extraOverwrites);
          for (const name of state.extraChannels) {
            const channel = await ensureChannel(guild, name, ChannelType.GuildText, parent, extraOverwrites);
            await channel.permissionOverwrites.set(extraOverwrites);
            created.push(channel);
          }
        }
        const pendingRole = guild.roles.cache.find(r => r.name === "仮参加") ?? await guild.roles.create({ name: "仮参加", color: 0x95a5a6, permissions: [], reason: "AevServerManager onboarding gate" });
        if (memberRole && state.memberAccess === "restricted") {
          for (const channelKey of ["community", "voice"]) {
            if (!state.channels.includes(channelKey)) continue;
            const parent = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name === CHANNELS[channelKey].category);
            if (parent) {
              await parent.permissionOverwrites.edit(guild.roles.everyone, { ViewChannel: false });
              await parent.permissionOverwrites.edit(memberRole, {
                ViewChannel: true, SendMessages: true, ReadMessageHistory: true
              });
            }
          }
        }
        const guideCategory = await ensureCategory(guild, "📚 コマンド一覧", [], botMember);
        await guideCategory.permissionOverwrites.set([
          { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] },
          { id: assistantRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] },
          ...adminRoles.map(role => ({ id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] })),
          { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory] }
        ]);
        const botGuideOverwrite = {
          id: botMember.id,
          allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages,
            PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks]
        };
        const guideDefinitions = [
          {
            name: "一般メンバー用コマンド",
            description: [
              "**/report** `member` `reason` [`evidence`] — 迷惑行為などを管理スタッフへ通報します。",
              "**/ping** — Botの応答状態を確認します。",
              "ルール同意・お問い合わせは各案内チャンネルのボタンから利用できます。",
              "※通報は審査依頼です。AIや通報だけでBANされることはありません。"
            ].join("\n"),
            overwrites: [
              { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] },
              botGuideOverwrite
            ]
          },
          {
            name: "管理補佐用コマンド",
            description: [
              "**/review** — AI確認待ちの審査を確認します。",
              "**/warn** `member` `reason` `type` — 確認済みの違反を警告記録に追加します。",
              "**/warnings** `member` — 対象メンバーの警告履歴を確認します。",
              "**/ban-request** `member` `reason` — BAN審査を申請します。管理補佐の投票後、管理者が最終判断します。",
              "**/ping** — Botの応答状態を確認します。",
              "※管理補佐だけではBANできません。採用・解雇やBot設定の変更もできません。"
            ].join("\n"),
            overwrites: [
              { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
              { id: assistantRole.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] },
              ...adminRoles.map(role => ({ id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] })),
              botGuideOverwrite
            ]
          },
          {
            name: "管理者用コマンド",
            description: [
              "**/setup** — サーバー構成ウィザードを開きます。",
              "**/hire** `member` — 管理補佐を採用します。",
              "**/fire** `member` — 管理補佐を解雇します。",
              "**/ai-monitor** `enabled` — AIテキスト監視を有効・無効にします。",
              "**/role-review** — 既存ロール構成を分析し、追加案を表示します。",
              "**BAN最終審査ボタン** — 管理補佐の審査後、最終承認または却下を行います。",
              "**/ping** — Botの応答状態を確認します。",
              "管理者は一般メンバー用・管理補佐用の一覧も閲覧できます。"
            ].join("\n"),
            overwrites: [
              { id: guild.roles.everyone.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
              { id: assistantRole.id, deny: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages] },
              ...adminRoles.map(role => ({ id: role.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] })),
              botGuideOverwrite
            ]
          }
        ];
        const guideChannels = [];
        for (const definition of guideDefinitions) {
          const channel = await ensureChannel(guild, definition.name, ChannelType.GuildText, guideCategory, definition.overwrites);
          await channel.permissionOverwrites.set(definition.overwrites);
          guideChannels.push(channel);
          const previousGuidePosts = await channel.messages.fetch({ limit: 20 }).catch(() => null);
          if (previousGuidePosts) {
            for (const message of previousGuidePosts.values()) {
              if (message.author.id === botMember.id &&
                  message.embeds.some(embed => embed.title === definition.name)) {
                await message.delete().catch(() => {});
              }
            }
          }
          await channel.send({
            embeds: [new EmbedBuilder().setColor(0x5865f2).setTitle(definition.name)
              .setDescription(definition.description)
              .setFooter({ text: "閲覧専用｜自分の役職と自分より下位の一覧を確認できます。" })],
            allowedMentions: { parse: [] }
          });
        }
        created.push(...guideChannels);

        const shortsParent = guild.channels.cache.find(c => c.type === ChannelType.GuildCategory && c.name === CHANNELS.info.category)
          ?? await ensureCategory(guild, "📺 CREATOR", [], botMember);
        const shortsChannel = await ensureChannel(guild, "ショート管理", ChannelType.GuildText, shortsParent, [
          { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] },
          { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks] }
        ]);
        await shortsChannel.permissionOverwrites.set([
          { id: guild.roles.everyone.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.ReadMessageHistory], deny: [PermissionFlagsBits.SendMessages] },
          { id: botMember.id, allow: [PermissionFlagsBits.ViewChannel, PermissionFlagsBits.SendMessages, PermissionFlagsBits.ReadMessageHistory, PermissionFlagsBits.EmbedLinks] }
        ]);
        created.push(shortsChannel);
        const review = created.find(c => c.name.startsWith("AI確認待ち")) ?? null;
        const rulesChannel = created.find(c => c.name === "ルール") ?? null;
        const ticketPanel = created.find(c => c.name === "お問い合わせ") ?? null;
        const log = created.find(c => c.name.startsWith("管理ログ")) ?? null;
        const settings = {
          guild_id: guild.id, guild_name: guild.name, configured_by: interaction.user.id,
          staff_role_ids: [...new Set([roles.staff?.id, roles.moderator?.id, assistantRole.id, ...(priorSettings?.staff_role_ids ?? [])].filter(Boolean))],
          log_channel_id: log?.id ?? null, review_channel_id: review?.id ?? null,
          onboarding_enabled: Boolean(rulesChannel), pending_role_id: pendingRole.id,
          member_role_id: memberRole.id, rules_channel_id: rulesChannel?.id ?? null,
          ticket_panel_channel_id: ticketPanel?.id ?? null,
          shorts_channel_id: shortsChannel.id,
          shorts_enabled_at: new Date().toISOString(),
          ai_moderation_enabled: Boolean(state.ai && process.env.OPENAI_API_KEY),
          setup_completed: true
        };
        const { error } = await db.from("aev_discord_guild_settings").upsert(settings, { onConflict: "guild_id" });
        if (error) throw error;
        for (const [roleKey, role] of Object.entries(roles)) await saveResource(guild.id, "role", roleKey, role.id);
        await saveResource(guild.id, "role", "member", memberRole.id);
        await saveResource(guild.id, "role", "pending", pendingRole.id);
        for (const channel of created) await saveResource(guild.id, "channel", channel.name, channel.id);
        await communityFeatures.setupOnboarding(guild, settings);
        await communityFeatures.publishTicketPanel(guild, settings);
        await audit(guild.id, interaction.user.id, "setup_completed_custom", null, {
          template: state.template, channels: state.channels, roles: state.roles, extraChannels: state.extraChannels,
          ai_moderation_enabled: settings.ai_moderation_enabled
        });
        sessions.delete(key);
        await interaction.editReply({ content: `構築が完了しました。\nカテゴリー設定：${state.channels.length}種類\n作成・確認したチャンネル：${created.length}件\nロール：${Object.keys(roles).length}件\nAI監視：${settings.ai_moderation_enabled ? "有効" : "無効"}${state.ai && !process.env.OPENAI_API_KEY ? "\n※OPENAI_API_KEY未設定のため、AI監視は無効のままです。" : ""}`, embeds: [], components: [] });
      } catch (error) {
        console.error("Interactive setup failed:", error);
        await interaction.editReply({ content: "構築中にエラーが発生しました。一部のリソースは作成済みの場合があります。Botの権限とログを確認してください。", embeds: [], components: [] });
      }
      return true;
    }
    await interaction.update(render(state, key));
    return true;
  }

  async function handleModal(interaction) {
    if (!interaction.customId?.startsWith("aevsetup-modal:")) return false;
    const key = sessionKey(interaction.guildId, interaction.user.id);
    const state = sessions.get(key);
    if (!state) {
      await interaction.reply({ content: "設定セッションが終了しました。/setup からやり直してください。", flags: MessageFlags.Ephemeral });
      return true;
    }
    const id = interaction.customId.slice("aevsetup-modal:".length);
    const names = interaction.fields.getTextInputValue("names").split("\n").map(x => x.trim()).filter(Boolean).slice(0, 8);
    if (id === "extra-channels") state.extraChannels = [...new Set(names.map(x => x.replace(/[\\/]/g, "-").slice(0, 90)))];
    if (id === "game-roles") state.gameRoles = [...new Set(names.map(x => x.replace(/[\\/]/g, "-").slice(0, 90)))];
    await interaction.reply({ ...render(state, key), flags: MessageFlags.Ephemeral });
    return true;
  }
  return { start, handle, handleModal };
}

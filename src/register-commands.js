import "dotenv/config";
import { REST, Routes, SlashCommandBuilder } from "discord.js";

for (const key of ["DISCORD_TOKEN", "DISCORD_CLIENT_ID"]) {
  if (!process.env[key]) throw new Error(`Missing environment variable: ${key}`);
}

const commands = [
  new SlashCommandBuilder().setName("ping").setDescription("Botの応答を確認します"),
  new SlashCommandBuilder().setName("hire").setDescription("管理者の手伝い係を採用します")
    .addUserOption(o => o.setName("member").setDescription("採用するユーザー").setRequired(true)),
  new SlashCommandBuilder().setName("fire").setDescription("管理者の手伝い係を解雇します")
    .addUserOption(o => o.setName("member").setDescription("解雇するユーザー").setRequired(true)),
  new SlashCommandBuilder().setName("role-review").setDescription("既存構成を分析し、推奨ロールを承認制で作成します"),
  new SlashCommandBuilder().setName("setup").setDescription("対話式メニューでサーバー構成を設定・作成します"),
  new SlashCommandBuilder().setName("rebuild").setDescription("既存構成を確認しながらサーバーを再構築します（既存リソースは削除しません）"),
  new SlashCommandBuilder().setName("ai-monitor").setDescription("AIテキスト監視の有効・無効を切り替えます")
    .addBooleanOption(o => o.setName("enabled").setDescription("trueで有効、falseで無効").setRequired(true)),
  new SlashCommandBuilder().setName("review").setDescription("AIが検知した確認待ち項目を1件表示します"),
  new SlashCommandBuilder().setName("report").setDescription("迷惑行為などを管理スタッフへ通報します")
    .addUserOption(o => o.setName("member").setDescription("通報対象のメンバー").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("通報理由").setRequired(true).setMaxLength(500))
    .addStringOption(o => o.setName("evidence").setDescription("証拠メッセージや補足（任意）").setRequired(false).setMaxLength(1000)),
  new SlashCommandBuilder().setName("ban-request").setDescription("BAN審査を申請します（承認が必要）")
    .addUserOption(o => o.setName("member").setDescription("対象メンバー").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("申請理由").setRequired(true).setMaxLength(500)),
  new SlashCommandBuilder().setName("warn").setDescription("確認済みの違反を記録します")
    .addUserOption(o => o.setName("member").setDescription("対象メンバー").setRequired(true))
    .addStringOption(o => o.setName("reason").setDescription("違反理由").setRequired(true).setMaxLength(500))
    .addStringOption(o => o.setName("type").setDescription("違反の種類").setRequired(true)
      .addChoices(
        { name: "迷惑行為", value: "harassment" },
        { name: "スパム", value: "spam" },
        { name: "不適切な発言", value: "inappropriate_language" },
        { name: "その他", value: "other" }
      )),
  new SlashCommandBuilder().setName("warnings").setDescription("警告履歴を確認します")
    .addUserOption(o => o.setName("member").setDescription("対象メンバー").setRequired(true))
].map(c => c.toJSON());

const rest = new REST({ version: "10" }).setToken(process.env.DISCORD_TOKEN);
await rest.put(Routes.applicationCommands(process.env.DISCORD_CLIENT_ID), { body: commands });
console.log("Global slash commands registered.");

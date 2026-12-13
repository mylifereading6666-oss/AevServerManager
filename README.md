# AevServerManager

Aev0rnJP の Discord サーバー管理 Bot です。

## 構成
- GitHub: Bot本体のソースコード
- Supabase: AevOmikujiプロジェクト内のDiscord専用テーブル
- Runtime: Node.js 20.11+
- Discord API: discord.js 14

## 初期実装
- `/ping`: Botの応答確認
- `/setup`: 管理用ロール・カテゴリ・管理ログ/通報チャンネルを作成（重複作成を抑止）
- `/warn`: スタッフが確認した違反を記録。4回目で自動BANし、サーバー別ブラックリストに登録
- `/warnings`: メンバーの警告履歴を確認
- サーバーごとの設定・警告履歴・BAN記録の永続化

## 安全仕様
- 管理者権限を持つメンバーとサーバー所有者は警告・自動BANの対象外です。
- 警告回数とブラックリストはサーバー単位・メンバー単位です。
- 4回目のBANは、スタッフが `/warn` で違反を確認・記録した場合に実行します。
- AIによる自動文脈判定、音声認識、AIプロバイダー連携はまだ未実装です。誤判定による自動処罰を避けるため、検証後に追加します。
- `/setup` は既存チャンネルやロールを削除しません。
- Botの最高ロールより上位のロールやメンバーにはDiscordの権限階層上、操作できません。

## 環境変数
`.env.example` を参照してください。Discord Bot Token と Supabase service role key は秘密情報です。GitHubへコミットせず、実行環境のSecretsに設定してください。

## 起動
```bash
npm install
npm run register
npm start
```
常時稼働にはNode.jsプロセスを継続実行できるホスティング環境が別途必要です。

## Supabase
AevOmikujiのSupabaseにDiscord専用テーブルを追加します。全テーブルでRLSを有効化し、anon/authenticatedからのアクセスを拒否します。BotサーバーだけがSecretsに保管したservice role keyでアクセスします。

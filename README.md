# AevServerManager

Aev0rnJP Discord server management bot.

## Stack
- Node.js 20.11+
- discord.js 14
- Supabase (AevOmikuji project, isolated `aev_discord_*` tables)
- OpenAI Moderation API for text triage

## Commands
- `/ping`: connection check
- `/setup`: create management roles and private channels without deleting existing resources
- `/ai-monitor enabled:true|false`: enable/disable AI text monitoring (server admin only)
- `/review`: show the next pending AI review (staff only)
- Review buttons: staff can confirm a violation or dismiss it
- `/warn`: manually record a staff-confirmed violation
- `/warnings`: inspect strike history

## AI moderation safety
- Requires the Discord Message Content intent and `OPENAI_API_KEY`.
- AI flags are suggestions, not verdicts. Messages are sent to a private staff review queue.
- No AI-only warning, deletion, mute, kick, or ban is performed.
- A staff member must explicitly confirm a review before a strike is recorded.
- The fourth confirmed strike triggers the configured automatic ban and a server-scoped blacklist entry, if enabled.
- Server owners and Discord administrators are excluded from moderation.
- Message text submitted for moderation is sent to the configured OpenAI API endpoint. Server owners should disclose this monitoring and data handling to members and enable it only after setting appropriate server rules and notice.
- Review content is stored in the Supabase review queue. Configure retention/deletion procedures appropriate to your server.

## Secrets
Set `DISCORD_TOKEN`, `DISCORD_CLIENT_ID`, `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY`, and `OPENAI_API_KEY` in the hosting provider's secret/environment settings. Never commit real values.

## Run
```bash
npm install
npm run register
npm start
```
The process must run continuously on a Node.js host. GitHub alone does not keep the bot online.

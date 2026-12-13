# AevServerManager

Aev0rnJP Discord server management bot.

## Stack
- Node.js 20.11+
- discord.js 14
- Supabase (AevOmikuji project, isolated `aev_discord_*` tables)
- OpenAI Moderation API for text triage

## Commands
- `/ping`: connection check
- `/setup`: opens an interactive, ephemeral setup wizard for server template, categories/channels, roles, member access, and AI moderation. Review the preview before creating resources. Existing resources are not deleted. The setup adds a dedicated pending-member permission rule; restricted-access mode also adds the selected member-role allowance.
- `/ai-monitor enabled:true|false`: enable/disable AI text monitoring (server admin only)
- `/review`: show the next pending AI review (staff only)
- Review buttons: staff can confirm a violation or dismiss it
- `/warn`: manually record a staff-confirmed violation
- `/warnings`: inspect strike history\n- `/role-review`: analyze the current server roles and present a proposal; only missing standard roles are created after administrator approval.
- `/hire member:@user`: administrator-only assistant hiring.
- `/fire member:@user`: administrator-only assistant dismissal.
- `/ban-request member:@user reason:...`: create a ban review; it never bans immediately. Existing role permissions and hierarchy are not modified.

## Interactive server setup
- `/setup` opens a multi-step Discord menu; no external dashboard is required.\n- Choose a server type (game community, friends, creator/fan, study/work, or custom).\n- Select channel categories, add custom text channels, choose roles, and enter game-specific role names.\n- Configure new-member visibility and AI moderation, then review a preview and explicitly confirm.\n- Staff-only and report channels are created with private visibility. Existing channels and roles are not deleted. Existing unsafe same-name channels are not reused for private areas.\n- Administrator roles are not created automatically; the server owner retains control of administrator assignment and role hierarchy.\n\n## Member onboarding and tickets
- New members receive the `仮参加` role and can access the rules channel only.
- They must read the rules and press the agreement button; the bot then swaps `仮参加` for `メンバー`.
- The pending-role channel restrictions are role-specific and do not hide channels from existing members.
- The `お問い合わせ` panel opens a private ticket channel visible to its creator, configured staff roles, and the bot.
- Each user may have one open ticket at a time. The creator or staff can close it; closed ticket records remain in Supabase.
- The initial rules text is a default template and should be reviewed/edited to match the server's actual rules before inviting members.

## Assistant staff and ban approval
- Administrators can hire/fire helpers with `/hire` and `/fire`.
- The `管理補佐` role has no Discord permission flags; it only grants access to staff-only channels and limited staff workflows.
- Helpers cannot hire/fire, change bot settings, manage the bot, or affect the server owner/Discord administrators.
- A ban request requires one administrator approval and two distinct currently active helpers. Any rejection blocks the request. The bot checks eligibility again before execution.
- AI moderation only creates a review item. A staff member confirms a violation; when the configured strike threshold is reached, the bot creates a ban request instead of banning immediately.
- Manual `/warn` and `/ban-request` follow the same approval-gated ban flow. No code path should execute a ban without the approval quorum.

## YouTube Shorts notifications
- Setup creates `ショート管理`, visible to members but read-only for them; administrators and the bot can post.
- Configure `YOUTUBE_API_KEY` and `YOUTUBE_CHANNEL_HANDLE` (default `@Aev0rnJP`) in hosting secrets.
- The bot polls the public uploads playlist every three minutes and posts new videos marked with `#Shorts` in the title or description.
- YouTube Data API does not expose a reliable public Shorts flag. The `#Shorts` marker is therefore required to avoid misclassifying ordinary videos.
- Only uploads published after Shorts notifications are enabled are posted.

## AI moderation safety
- Requires the Discord Message Content intent and `OPENAI_API_KEY`.
- AI flags are suggestions, not verdicts. Messages are sent to a private staff review queue.
- No AI-only warning, deletion, mute, kick, or ban is performed.
- A staff member must explicitly confirm a review before a strike is recorded.
- The configured strike threshold creates a ban approval request; the bot bans only after one administrator and two currently active assistants approve.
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

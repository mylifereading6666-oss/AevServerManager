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
- `/report member:@user reason:... evidence:...`: any member can submit a report with optional evidence; AI triage is used when enabled, then the case goes to helper review and administrator final review.
- `/ban-request member:@user reason:...`: staff can submit a manual ban review; it never bans immediately.

## Interactive server setup
- `/setup` opens a multi-step Discord menu; no external dashboard is required.\n- Choose a server type (game community, friends, creator/fan, study/work, or custom).\n- Select channel categories, add custom text channels, choose roles, and enter game-specific role names.\n- Configure new-member visibility and AI moderation, then review a preview and explicitly confirm.\n- Staff-only and report channels are created with private visibility. Existing channels and roles are not deleted. Existing unsafe same-name channels are not reused for private areas.\n- Administrator roles are not created automatically; the server owner retains control of administrator assignment and role hierarchy.\n\n## Role-based command guide channels
- Setup creates a read-only `📚 コマンド一覧` category with three channels: `一般メンバー用コマンド`, `管理補佐用コマンド`, and `管理者用コマンド`.
- General members can view only the general command list.
- Active helpers can view the general and helper command lists.
- Administrators can view all three lists. Discord Administrator permissions bypass channel visibility denies as expected; configured administrator role IDs are also granted view access.
- The guide channels are read-only for normal roles. Re-running `/setup` refreshes the bot's guide post without duplicating it and does not delete unrelated messages.
- The assistant role is created with no Discord permission flags; actual helper membership is still controlled by administrator-only `/hire` and `/fire`.

## Member onboarding and tickets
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
- AI-flagged messages and user-submitted reports are routed to the private review channel with the available evidence.
- The active helpers assigned to a case vote approve/reject. A strict majority of all eligible active helpers marks the case as helper-recommended; if a majority cannot be reached, the case is deferred to the administrator.
- In every case, the administrator must make the final decision. Only the administrator's explicit final approval executes a Discord ban. A helper vote, AI result, report, warning threshold, or staff confirmation can never execute a ban by itself.
- The administrator can reject the case at the final stage; rejection closes the request without a ban or blacklist entry.
- Server owners and Discord administrators are excluded from moderation targets.

## YouTube Shorts notifications
- Setup creates `ショート管理`, visible to members but read-only for them; administrators and the bot can post.
- Configure `YOUTUBE_API_KEY` and `YOUTUBE_CHANNEL_HANDLE` (default `@Aev0rnJP`) in hosting secrets.
- The bot polls the public uploads playlist every three minutes and posts new videos marked with `#Shorts` in the title or description.
- YouTube Data API does not expose a reliable public Shorts flag. The `#Shorts` marker is therefore required to avoid misclassifying ordinary videos.
- Only uploads published after Shorts notifications are enabled are posted.

## AI moderation safety
- Requires the Discord Message Content intent and `OPENAI_API_KEY`.
- AI flags are suggestions, not verdicts. Flagged messages are sent with evidence to the private helper/admin review flow.
- User reports can include supporting evidence; when AI monitoring is enabled, the report text is also analyzed for triage.
- No AI-only warning, deletion, mute, kick, or ban is performed.
- Staff can separately confirm or dismiss an AI review to maintain the warning history; this does not bypass the helper review and administrator final approval required for a ban.
- Only an administrator's explicit final approval can execute a ban.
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

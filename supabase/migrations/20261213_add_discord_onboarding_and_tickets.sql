-- AevServerManager: onboarding and private support tickets
alter table public.aev_discord_guild_settings
  add column if not exists onboarding_enabled boolean not null default true,
  add column if not exists pending_role_id text,
  add column if not exists member_role_id text,
  add column if not exists rules_channel_id text,
  add column if not exists ticket_category_id text,
  add column if not exists ticket_panel_channel_id text,
  add column if not exists rules_text text not null default '1. 他のメンバーを尊重し、礼儀を守ってください。
2. 暴言・嫌がらせ・差別的な発言は禁止です。
3. スパム、無断宣伝、荒らし行為は禁止です。
4. 個人情報や他人のプライバシーを投稿しないでください。
5. スタッフの案内とDiscordの利用規約に従ってください。';

create table if not exists public.aev_discord_tickets (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null references public.aev_discord_guild_settings(guild_id) on delete cascade,
  user_id text not null,
  username text not null default '',
  channel_id text not null unique,
  subject text not null default '',
  status text not null default 'open' check (status in ('open','closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz,
  closed_by text
);
create index if not exists aev_discord_tickets_user_open_idx
  on public.aev_discord_tickets(guild_id,user_id,status);
create index if not exists aev_discord_tickets_status_idx
  on public.aev_discord_tickets(guild_id,status,created_at desc);
alter table public.aev_discord_tickets enable row level security;
revoke all on public.aev_discord_tickets from public, anon, authenticated;
grant all on public.aev_discord_tickets to service_role;

-- AevServerManager: assistant staff, approval-gated bans, and YouTube Shorts delivery
alter table public.aev_discord_guild_settings
  add column if not exists shorts_channel_id text,
  add column if not exists youtube_channel_id text;

create table if not exists public.aev_discord_assistants (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null references public.aev_discord_guild_settings(guild_id) on delete cascade,
  user_id text not null,
  username text not null default '',
  role_id text,
  status text not null default 'active' check (status in ('active','fired')),
  hired_by text not null,
  hired_at timestamptz not null default now(),
  fired_by text,
  fired_at timestamptz,
  unique (guild_id,user_id)
);
create index if not exists aev_discord_assistants_active_idx
  on public.aev_discord_assistants(guild_id,status);

create table if not exists public.aev_discord_ban_requests (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null references public.aev_discord_guild_settings(guild_id) on delete cascade,
  user_id text not null,
  username text not null default '',
  reason text not null,
  source text not null default 'moderation',
  strike_count integer not null default 0,
  status text not null default 'pending' check (status in ('pending','approved','rejected','executed','failed')),
  created_by text,
  created_at timestamptz not null default now(),
  decided_at timestamptz,
  executed_at timestamptz,
  execution_error text
);
create index if not exists aev_discord_ban_requests_pending_idx
  on public.aev_discord_ban_requests(guild_id,status,created_at desc);

create table if not exists public.aev_discord_ban_votes (
  id uuid primary key default gen_random_uuid(),
  request_id uuid not null references public.aev_discord_ban_requests(id) on delete cascade,
  guild_id text not null,
  voter_id text not null,
  voter_type text not null check (voter_type in ('admin','assistant')),
  decision text not null check (decision in ('approve','reject')),
  created_at timestamptz not null default now(),
  unique (request_id,voter_id)
);
create index if not exists aev_discord_ban_votes_request_idx
  on public.aev_discord_ban_votes(request_id,voter_type,decision);

create table if not exists public.aev_discord_youtube_posts (
  id uuid primary key default gen_random_uuid(),
  guild_id text not null references public.aev_discord_guild_settings(guild_id) on delete cascade,
  video_id text not null,
  title text not null default '',
  video_url text not null,
  published_at timestamptz,
  posted_at timestamptz not null default now(),
  unique (guild_id,video_id)
);

alter table public.aev_discord_assistants enable row level security;
alter table public.aev_discord_ban_requests enable row level security;
alter table public.aev_discord_ban_votes enable row level security;
alter table public.aev_discord_youtube_posts enable row level security;
revoke all on public.aev_discord_assistants, public.aev_discord_ban_requests,
  public.aev_discord_ban_votes, public.aev_discord_youtube_posts from public, anon, authenticated;
grant all on public.aev_discord_assistants, public.aev_discord_ban_requests,
  public.aev_discord_ban_votes, public.aev_discord_youtube_posts to service_role;

alter table public.aev_discord_guild_settings
  add column if not exists shorts_enabled_at timestamptz;
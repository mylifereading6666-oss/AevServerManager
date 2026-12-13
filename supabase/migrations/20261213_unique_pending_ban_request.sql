create unique index if not exists aev_discord_one_pending_ban_per_user_idx
  on public.aev_discord_ban_requests(guild_id,user_id)
  where status = 'pending';
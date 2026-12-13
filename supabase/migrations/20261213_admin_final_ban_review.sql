alter table public.aev_discord_ban_requests
  add column if not exists assistant_eligible_ids jsonb not null default '[]'::jsonb,
  add column if not exists assistant_total_count integer not null default 0,
  add column if not exists assistant_review_status text not null default 'pending',
  add column if not exists admin_decision text,
  add column if not exists admin_decided_by text,
  add column if not exists admin_decided_at timestamptz,
  add column if not exists evidence_text text,
  add column if not exists evidence_channel_id text,
  add column if not exists evidence_message_id text;

alter table public.aev_discord_ban_requests
  add constraint aev_discord_ban_requests_assistant_total_nonnegative
    check (assistant_total_count >= 0),
  add constraint aev_discord_ban_requests_assistant_review_status_check
    check (assistant_review_status in ('pending', 'recommended', 'deferred', 'skipped')),
  add constraint aev_discord_ban_requests_admin_decision_check
    check (admin_decision is null or admin_decision in ('approve', 'reject')),
  add constraint aev_discord_ban_requests_assistant_eligible_array_check
    check (jsonb_typeof(assistant_eligible_ids) = 'array');
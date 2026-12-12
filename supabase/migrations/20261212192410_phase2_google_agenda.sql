create table public.phase2_google_agenda_connections (
  user_id uuid primary key references auth.users(id) on delete cascade,
  encrypted_connection text not null check (char_length(encrypted_connection) between 40 and 1500000),
  updated_at timestamptz not null default now()
);

alter table public.phase2_google_agenda_connections enable row level security;
revoke all on public.phase2_google_agenda_connections from public, anon, authenticated;
grant select, insert, update, delete on public.phase2_google_agenda_connections to authenticated;
create policy google_agenda_own_connection on public.phase2_google_agenda_connections
  for all to authenticated using (user_id = (select auth.uid()))
  with check (user_id = (select auth.uid()));

create index phase2_planned_expenses_agenda_payments
  on public.phase2_planned_expenses using gin ((context -> 'agenda' -> 'paymentMonths') jsonb_path_ops);

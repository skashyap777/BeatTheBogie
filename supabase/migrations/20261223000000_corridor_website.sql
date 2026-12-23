-- Compatible with existing corridor tables. Creates a baseline for a new project.
create table if not exists public.rail_gates (
  id text primary key,
  name text,
  locality text,
  track_km double precision,
  latitude double precision,
  longitude double precision,
  flyover_detour text,
  detour_minutes integer,
  detour_extra_km double precision,
  status text,
  last_report_at timestamptz
);

create table if not exists public.live_corridor_trains (
  id text primary key,
  train_number text not null,
  train_name text not null,
  short_name text,
  direction integer not null check (direction in (-1, 1)),
  track_km double precision not null,
  speed_kmh double precision not null,
  length_meters double precision default 540,
  delay_minutes integer,
  is_verified boolean default false,
  position_source text not null,
  track_line text,
  origin text,
  destination text,
  route text,
  color text,
  updated_at timestamptz not null default now()
);

alter table public.live_corridor_trains add column if not exists observed_at timestamptz;

alter table public.rail_gates enable row level security;
alter table public.live_corridor_trains enable row level security;
grant select on public.rail_gates, public.live_corridor_trains to anon, authenticated;

drop policy if exists btb_web_read_gates on public.rail_gates;
create policy btb_web_read_gates on public.rail_gates for select to anon, authenticated using (true);
drop policy if exists btb_web_read_trains on public.live_corridor_trains;
create policy btb_web_read_trains on public.live_corridor_trains for select to anon, authenticated using (true);

create table if not exists public.btb_community_reports (
  id bigint generated always as identity primary key,
  gate_id text not null check (gate_id in ('LC-9', 'LC-8', 'LC-8B', 'LC-7', 'LC-6', 'LC-4', 'LC-2', 'LC-1')),
  status text not null check (status in ('open', 'closed')),
  created_at timestamptz not null default clock_timestamp()
);
create index if not exists btb_community_reports_recent
  on public.btb_community_reports (gate_id, created_at desc, id desc);

alter table public.btb_community_reports enable row level security;
revoke all on public.btb_community_reports from public, anon, authenticated;

create or replace function public.btb_latest_reports()
returns table (gate_id text, status text, created_at timestamptz)
language sql stable security definer set search_path = ''
as $$
  select distinct on (report.gate_id) report.gate_id, report.status, report.created_at
  from public.btb_community_reports as report
  where report.created_at >= now() - interval '10 minutes'
  order by report.gate_id, report.created_at desc, report.id desc;
$$;

create or replace function public.btb_submit_report(crossing_id text, crossing_status text)
returns table (gate_id text, status text, created_at timestamptz)
language plpgsql security definer set search_path = ''
as $$
begin
  if crossing_id is null or crossing_id not in ('LC-9', 'LC-8', 'LC-8B', 'LC-7', 'LC-6', 'LC-4', 'LC-2', 'LC-1')
    or crossing_status is null or crossing_status not in ('open', 'closed') then
    raise exception using errcode = '22023', message = 'Invalid crossing report';
  end if;

  -- Serialize writes for a single gate so simultaneous requests cannot bypass its cooldown.
  perform pg_advisory_xact_lock(468027, hashtext(crossing_id));
  if exists (
    select 1 from public.btb_community_reports as report
    where report.gate_id = crossing_id and report.created_at > clock_timestamp() - interval '10 seconds'
  ) then
    raise exception using errcode = 'P0001', message = 'Crossing report cooldown';
  end if;

  return query
    insert into public.btb_community_reports as report (gate_id, status)
    values (crossing_id, crossing_status)
    returning report.gate_id, report.status, report.created_at;
end;
$$;

revoke execute on function public.btb_latest_reports() from public, anon, authenticated;
revoke execute on function public.btb_submit_report(text, text) from public, anon, authenticated;
grant execute on function public.btb_latest_reports() to anon, authenticated;
grant execute on function public.btb_submit_report(text, text) to anon, authenticated;

-- CRM for leads and clients (/crm/). NOT APPLIED until the owner says yes.
-- Only NEW tables, indexes, policies and functions. No DROP, no TRUNCATE, no DELETE, no change to any existing table,
-- policy or storage bucket.
-- Who may use the CRM tables: signed in and NOT anonymous (same rule as the admin tables):
--   not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false)
-- Visitors (anon) get nothing on any crm_ table. The website forms write only through public.submit_lead(...).

-- ---------- Tables ----------

create table public.crm_leads (
  id               uuid primary key default gen_random_uuid(),
  created_at       timestamptz not null default now(),
  updated_at       timestamptz not null default now(),
  name             text not null check (char_length(name) between 1 and 80),
  phone            text not null check (char_length(phone) between 5 and 20),   -- normalised: 01XXXXXXXXX (Egypt) or +digits
  email            text check (email is null or char_length(email) <= 120),
  car_interest     text check (car_interest is null or char_length(car_interest) <= 160),
  budget           text check (budget is null or char_length(budget) <= 80),
  source           text not null default 'other'
                   check (source in ('website_contact','website_car','walk_in','referral','social','other')),
  stage            text not null default 'new' check (stage in ('new','contacted','visit','closed','lost')),
  stage_changed_at timestamptz not null default now(),   -- for "days in stage" on the board
  lost_reason      text check (lost_reason is null or lost_reason in ('price','bought_elsewhere','no_answer','other')),
  assigned_to      text check (assigned_to is null or char_length(assigned_to) <= 60),
  notes            text not null default '' check (char_length(notes) <= 4000),
  language         text not null default 'ar' check (language in ('en','ar')),
  next_followup_at timestamptz,
  closed_at        timestamptz,
  is_demo          boolean not null default false
);
create index crm_leads_phone_idx on public.crm_leads (phone);
create index crm_leads_stage_idx on public.crm_leads (stage);
create index crm_leads_created_idx on public.crm_leads (created_at);

create table public.crm_calls (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.crm_leads (id) on delete cascade,
  created_at  timestamptz not null default now(),
  created_by  text check (created_by is null or char_length(created_by) <= 120),
  kind        text not null default 'call' check (kind in ('call','whatsapp','visit','note')),
  outcome     text check (outcome is null or char_length(outcome) <= 40),
  notes       text not null default '' check (char_length(notes) <= 2000),
  next_action text check (next_action is null or char_length(next_action) <= 200),
  next_date   date
);
create index crm_calls_lead_idx on public.crm_calls (lead_id, created_at);

create table public.crm_deals (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.crm_leads (id) on delete cascade,
  created_at  timestamptz not null default now(),
  deal_date   date not null default ((now() at time zone 'Africa/Cairo')::date),
  salesperson text check (salesperson is null or char_length(salesperson) <= 60),
  car_name    text not null check (char_length(car_name) between 1 and 160),
  amount      numeric(14,2) check (amount is null or amount >= 0),
  notes       text not null default '' check (char_length(notes) <= 2000),
  is_demo     boolean not null default false
);
create index crm_deals_lead_idx on public.crm_deals (lead_id);
create index crm_deals_date_idx on public.crm_deals (deal_date);

create table public.crm_tasks (
  id          uuid primary key default gen_random_uuid(),
  lead_id     uuid not null references public.crm_leads (id) on delete cascade,
  created_at  timestamptz not null default now(),
  kind        text not null default 'follow_up' check (kind in ('follow_up','after_sale_check','service_reminder','custom')),
  due_date    date not null,
  done        boolean not null default false,
  done_at     timestamptz,
  note        text not null default '' check (char_length(note) <= 500),
  is_demo     boolean not null default false
);
create index crm_tasks_open_idx on public.crm_tasks (done, due_date);
create index crm_tasks_lead_idx on public.crm_tasks (lead_id);

-- Small CRM settings: WhatsApp message templates, team names, each person's EN/AR choice. Never visible to visitors.
create table public.crm_settings (
  key        text primary key check (char_length(key) between 1 and 80),
  value      jsonb not null default '{}'::jsonb,
  updated_at timestamptz not null default now()
);

-- ---------- Row level security: staff only, visitors nothing ----------

alter table public.crm_leads    enable row level security;
alter table public.crm_calls    enable row level security;
alter table public.crm_deals    enable row level security;
alter table public.crm_tasks    enable row level security;
alter table public.crm_settings enable row level security;

revoke all on table public.crm_leads, public.crm_calls, public.crm_deals, public.crm_tasks, public.crm_settings from anon, public;
grant select, insert, update, delete on table public.crm_leads, public.crm_calls, public.crm_deals, public.crm_tasks, public.crm_settings to authenticated;

create policy "crm staff" on public.crm_leads for all to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
create policy "crm staff" on public.crm_calls for all to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
create policy "crm staff" on public.crm_deals for all to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
create policy "crm staff" on public.crm_tasks for all to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
create policy "crm staff" on public.crm_settings for all to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));

-- ---------- updated_at on leads ----------

create function public.crm_touch_updated_at() returns trigger
language plpgsql set search_path = '' as $$
begin
  new.updated_at := now();
  if new.stage is distinct from old.stage then new.stage_changed_at := now(); end if;
  return new;
end $$;
revoke all on function public.crm_touch_updated_at() from public, anon, authenticated;

create trigger crm_leads_touch before update on public.crm_leads
  for each row execute function public.crm_touch_updated_at();

-- ---------- Website forms: the only way in for visitors ----------
-- Returns true when accepted (also when it is quietly ignored: honeypot filled, too many tries), false when invalid.
-- Never returns stored data.

create function public.submit_lead(
  p_name         text,
  p_phone        text,
  p_car_interest text default null,
  p_notes        text default null,
  p_source       text default 'website_contact',
  p_language     text default 'en',
  p_website      text default null    -- honeypot: a hidden field people never fill
) returns boolean
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_name   text := btrim(regexp_replace(coalesce(p_name, ''), '\s+', ' ', 'g'));
  v_raw    text := btrim(coalesce(p_phone, ''));
  v_phone  text;
  v_car    text := nullif(btrim(regexp_replace(coalesce(p_car_interest, ''), '\s+', ' ', 'g')), '');
  v_notes  text := btrim(coalesce(p_notes, ''));
  v_source text := coalesce(p_source, 'website_contact');
  v_lang   text := coalesce(p_language, 'en');
  v_today  date := (now() at time zone 'Africa/Cairo')::date;
  v_lead   public.crm_leads%rowtype;
  v_recent integer;
begin
  -- Honeypot filled: a robot. Say ok, write nothing.
  if coalesce(btrim(p_website), '') <> '' then return true; end if;

  if char_length(v_name) < 2 or char_length(v_name) > 80 then return false; end if;
  if char_length(v_notes) > 1000 then return false; end if;
  if v_car is not null and char_length(v_car) > 160 then return false; end if;
  if v_source not in ('website_contact', 'website_car') then return false; end if;
  if v_lang not in ('en', 'ar') then return false; end if;

  -- Phone: Egyptian mobile only, as 01XXXXXXXXX. Arabic digits, spaces, +20 / 0020 / 20 are accepted.
  if char_length(v_raw) > 25 or v_raw !~ '^[0-9٠-٩۰-۹+()\s.-]+$' then return false; end if;
  v_phone := regexp_replace(translate(v_raw, '٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹', '01234567890123456789'), '[^0-9]', '', 'g');
  if v_phone like '0020%' then v_phone := '0' || substr(v_phone, 5);
  elsif v_phone like '20%' and char_length(v_phone) = 12 then v_phone := '0' || substr(v_phone, 3);
  elsif v_phone like '1%' and char_length(v_phone) = 10 then v_phone := '0' || v_phone;
  end if;
  if v_phone !~ '^01[0125][0-9]{8}$' then return false; end if;

  -- One at a time per phone, so two quick clicks cannot both write.
  perform pg_catalog.pg_advisory_xact_lock(pg_catalog.hashtext('crm_submit_lead:' || v_phone));

  -- At most 3 website submissions per phone per hour; more are quietly ignored.
  select (select count(*) from public.crm_leads l
           where l.phone = v_phone and l.source in ('website_contact', 'website_car') and l.created_at > now() - interval '1 hour')
       + (select count(*) from public.crm_calls c join public.crm_leads l on l.id = c.lead_id
           where l.phone = v_phone and c.created_by = 'website' and c.created_at > now() - interval '1 hour')
    into v_recent;
  if v_recent >= 3 then return true; end if;

  -- Flood guard for the whole form: at most 300 new website leads per hour; more are quietly ignored.
  if (select count(*) from public.crm_leads l
       where l.source in ('website_contact', 'website_car') and l.created_at > now() - interval '1 hour') >= 300 then
    return true;
  end if;

  -- The same person already has an open lead (not closed): add a note to it instead of a second lead.
  select * into v_lead from public.crm_leads l
   where l.phone = v_phone and l.stage <> 'closed'
   order by l.updated_at desc limit 1;

  if found then
    insert into public.crm_calls (lead_id, created_by, kind, outcome, notes)
    values (v_lead.id, 'website', 'note', 'contacted_again',
            left('Contacted us again from the website.' ||
                 case when v_car is not null then ' Car: ' || v_car || '.' else '' end ||
                 case when v_notes <> '' then E'\n' || v_notes else '' end, 2000));
    update public.crm_leads
       set updated_at       = now(),
           next_followup_at = least(coalesce(next_followup_at, now()), now()),
           car_interest     = coalesce(car_interest, v_car),
           stage            = case when stage = 'lost' then 'new' else stage end,
           lost_reason      = case when stage = 'lost' then null else lost_reason end
     where id = v_lead.id;
    if not exists (select 1 from public.crm_tasks t
                    where t.lead_id = v_lead.id and not t.done and t.kind = 'follow_up' and t.due_date <= v_today) then
      insert into public.crm_tasks (lead_id, kind, due_date, note)
      values (v_lead.id, 'follow_up', v_today, 'Contacted us again from the website');
    end if;
    return true;
  end if;

  insert into public.crm_leads (name, phone, car_interest, source, stage, notes, language)
  values (v_name, v_phone, v_car, v_source, 'new', v_notes, v_lang);
  return true;
end $$;

revoke all on function public.submit_lead(text, text, text, text, text, text, text) from public;
grant execute on function public.submit_lead(text, text, text, text, text, text, text) to anon, authenticated;

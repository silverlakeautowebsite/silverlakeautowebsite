-- One lead = at most one deal (one client = one sale).
-- NOT APPLIED YET: written for the owner to review first.
--
-- 1) Duplicate deals: only the newest deal of each lead is kept (newest created_at; id breaks a tie).
-- 2) Duplicate after-sale tasks (a second closing added a second set): only the newest task of each kind
--    per lead is kept. After-sale tasks = 'after_sale_check', 'service_reminder', and 'custom' tasks whose
--    note starts with 'Yearly check-in'. Follow-ups and other tasks are not touched.
-- 3) A unique index on crm_deals(lead_id): from now on the database itself refuses a second deal for a lead.
--
-- Nothing else changes: no table, column, policy or function is altered or dropped
-- (the existing non-unique index crm_deals_lead_idx stays).

with ranked as (
  select id,
         row_number() over (partition by lead_id order by created_at desc, id desc) as n
  from public.crm_deals
)
delete from public.crm_deals d
using ranked r
where d.id = r.id
  and r.n > 1;

with ranked as (
  select id,
         row_number() over (partition by lead_id, kind order by created_at desc, id desc) as n
  from public.crm_tasks
  where kind in ('after_sale_check', 'service_reminder')
     or (kind = 'custom' and note like 'Yearly check-in%')
)
delete from public.crm_tasks t
using ranked r
where t.id = r.id
  and r.n > 1;

create unique index if not exists crm_deals_one_per_lead on public.crm_deals (lead_id);

-- Test of public.submit_lead (website forms). Safe to read; safe to run: everything is inside one transaction that
-- ends with ROLLBACK, so nothing is kept. Uses a made-up test number (01000000099) that no real person has.
-- Run in the Supabase SQL editor only if you want to; every line says what it should return.

begin;

-- Act as a website visitor (role anon), the way the contact form does.
set local role anon;

-- 1. Bad input is refused (returns false, writes nothing).
select public.submit_lead('A', '01000000099')                        as one_letter_name_false;
select public.submit_lead(repeat('x', 81), '01000000099')            as name_too_long_false;
select public.submit_lead('Test Person', '12345')                    as not_an_egyptian_mobile_false;
select public.submit_lead('Test Person', '01300000099')              as wrong_prefix_013_false;
select public.submit_lead('Test Person', '01000000099', null, repeat('x', 1001)) as notes_over_1000_false;
select public.submit_lead('Test Person', '01000000099', null, null, 'walk_in')    as source_not_website_false;
select public.submit_lead('Test Person', '01000000099', null, null, 'website_contact', 'fr') as language_false;

-- 2. Honeypot filled: says ok (true) but writes nothing.
select public.submit_lead('Robot', '01000000098', null, null, 'website_contact', 'en', 'http://spam') as honeypot_true_no_write;

-- 3. First real submission: a new lead. The +20 form is turned into 01000000099.
select public.submit_lead('  Test   Person ', '+20 100 000 0099', 'BYD Seal 2025', 'Cash', 'website_car', 'ar') as first_true;

-- 4. Same phone again (lead is not closed): no second lead, a "contacted us again" note + a follow-up task for today.
select public.submit_lead('Test Person', '01000000099', null, 'Any news?') as second_true;
select public.submit_lead('Test Person', '٠١٠٠٠٠٠٠٠٩٩')                    as third_arabic_digits_true;

-- 5. Fourth within the hour: still says true, but is quietly ignored (limit 3 per phone per hour).
select public.submit_lead('Test Person', '01000000099', null, 'Fourth') as fourth_true_but_ignored;

-- 6. Visitors still cannot read anything (expected: ERROR permission denied for table crm_leads).
--    Kept as a comment because an error would end the transaction early:
-- select * from public.crm_leads;

-- Back to the owner role to look at what was written.
reset role;

select count(*) = 1  as exactly_one_lead          from public.crm_leads where phone = '01000000099';
select count(*) = 0  as honeypot_wrote_nothing    from public.crm_leads where phone = '01000000098';
select name = 'Test Person' and source = 'website_car' and language = 'ar' and stage = 'new'
       and car_interest = 'BYD Seal 2025' and notes = 'Cash' as lead_saved_right
  from public.crm_leads where phone = '01000000099';
select count(*) = 2  as two_contacted_again_notes  -- the 2nd and 3rd; the 4th was ignored
  from public.crm_calls c join public.crm_leads l on l.id = c.lead_id
 where l.phone = '01000000099' and c.created_by = 'website' and c.outcome = 'contacted_again';
select count(*) = 1  as one_follow_up_task_today
  from public.crm_tasks t join public.crm_leads l on l.id = t.lead_id
 where l.phone = '01000000099' and t.kind = 'follow_up' and not t.done;

rollback;   -- nothing is kept

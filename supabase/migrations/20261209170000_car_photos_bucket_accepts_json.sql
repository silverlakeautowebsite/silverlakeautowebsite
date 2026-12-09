-- Applied to Supabase project wrzdssqrcynwjnyywnne on 2026-12-09 with the owner's OK. Kept here as a record.
-- Lets the public car-photos bucket also accept JSON files, so the admin Settings page can save site/settings.json
-- (showroom photos for the home slider, extra WhatsApp/phone numbers, Google Maps embed link).
-- One UPDATE of the bucket's allowed file types. No DROP, no DELETE, no TRUNCATE, no ALTER; no table or row of site data changes.
-- Who may write is unchanged: only signed-in, non-anonymous users (storage policies "car photos admin insert/update/delete").
update storage.buckets
set allowed_mime_types = array['image/jpeg', 'image/png', 'image/webp', 'application/json']
where id = 'car-photos';

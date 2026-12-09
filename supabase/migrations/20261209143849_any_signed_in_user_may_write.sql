-- Applied to Supabase project wrzdssqrcynwjnyywnne on 2026-12-09 (version 20261209143849). Kept here as a record.
-- Any signed-in (non-anonymous) user may write. Visitors (anon) stay read-only.
-- Only ALTER POLICY (changes existing rules in place) and one REVOKE. No DROP, no DELETE, no TRUNCATE, no rows touched.
-- "not anonymous" = not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false)
-- Safe only while public sign-up and anonymous sign-ins are OFF in Supabase Authentication settings.

-- ---------- cars ----------
alter policy "admin insert" on public.cars to authenticated
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin update" on public.cars to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin delete" on public.cars to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "signed in read" on public.cars to authenticated
  using (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false)
         or (is_published and status <> 'sold'));

-- ---------- car_colors ----------
alter policy "admin insert" on public.car_colors to authenticated
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin update" on public.car_colors to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin delete" on public.car_colors to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "signed in read" on public.car_colors to authenticated
  using (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false)
         or exists (select 1 from public.cars c
                    where c.id = car_colors.car_id and c.is_published and c.status <> 'sold'));

-- ---------- car_photos ----------
alter policy "admin insert" on public.car_photos to authenticated
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin update" on public.car_photos to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin delete" on public.car_photos to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "signed in read" on public.car_photos to authenticated
  using (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false)
         or exists (select 1 from public.cars c
                    where c.id = car_photos.car_id and c.is_published and c.status <> 'sold'));

-- ---------- car_videos ----------
alter policy "admin insert" on public.car_videos to authenticated
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin update" on public.car_videos to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin delete" on public.car_videos to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "signed in read" on public.car_videos to authenticated
  using (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false)
         or exists (select 1 from public.cars c
                    where c.id = car_videos.car_id and c.is_published and c.status <> 'sold'));

-- ---------- site_settings (reading is already open to everyone; unchanged) ----------
alter policy "admin insert" on public.site_settings to authenticated
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin update" on public.site_settings to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin delete" on public.site_settings to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));

-- ---------- branches (reading is already open to everyone; unchanged) ----------
alter policy "admin insert" on public.branches to authenticated
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin update" on public.branches to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "admin delete" on public.branches to authenticated
  using      (not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));

-- ---------- storage bucket car-photos (public URLs keep working: the bucket is public) ----------
alter policy "car photos admin insert" on storage.objects to authenticated
  with check (bucket_id = 'car-photos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "car photos admin update" on storage.objects to authenticated
  using      (bucket_id = 'car-photos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
  with check (bucket_id = 'car-photos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "car photos admin delete" on storage.objects to authenticated
  using      (bucket_id = 'car-photos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
alter policy "car photos admin read" on storage.objects to authenticated
  using      (bucket_id = 'car-photos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));

-- ---------- visitors can never write (they already cannot; this makes it explicit) ----------
revoke insert, update, delete, truncate
  on public.cars, public.car_colors, public.car_photos, public.car_videos, public.site_settings, public.branches
  from anon;

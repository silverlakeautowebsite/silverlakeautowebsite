-- Car videos can be an uploaded file (WebM or MP4), not only a link. Additive only: no DROP, no DELETE, no TRUNCATE,
-- no existing row, column, policy or bucket changes. Safe to run twice.
--
-- 1. car_videos.storage_path: the file's path inside the car-videos bucket (cars/<car_id>/videos/<time>-<random>.webm).
--    Empty for link videos. For a file video, url also holds the file's public address, so older code keeps working.
alter table public.car_videos add column if not exists storage_path text;

-- 2. A public bucket only for videos. The car-photos bucket stays as it is (5 MB, pictures and JSON only).
--    50 MB per file (52428800 bytes) is the largest a single upload may be on the Supabase Free plan; keep
--    VIDEO_MAX_MB in js/config.js equal to it.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('car-videos', 'car-videos', true, 52428800, array['video/webm', 'video/mp4'])
on conflict (id) do nothing;

-- 3. Who may write: the same rule as the car-photos bucket (signed-in, non-anonymous users). Visitors only watch
--    through the public address (a public bucket needs no read policy for that).
do $$
begin
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'car videos admin insert') then
    create policy "car videos admin insert" on storage.objects for insert to authenticated
      with check (bucket_id = 'car-videos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'car videos admin update') then
    create policy "car videos admin update" on storage.objects for update to authenticated
      using (bucket_id = 'car-videos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false))
      with check (bucket_id = 'car-videos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'car videos admin delete') then
    create policy "car videos admin delete" on storage.objects for delete to authenticated
      using (bucket_id = 'car-videos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
  end if;
  if not exists (select 1 from pg_policies where schemaname = 'storage' and tablename = 'objects' and policyname = 'car videos admin read') then
    create policy "car videos admin read" on storage.objects for select to authenticated
      using (bucket_id = 'car-videos' and not coalesce((select (auth.jwt() ->> 'is_anonymous')::boolean), false));
  end if;
end $$;

-- Visitors (anon) see every PUBLISHED car, sold ones included (they show with a "Sold" badge, after the cars in stock).
-- Drafts (is_published = false) stay hidden from visitors.
-- Changes only the four "visitors read" SELECT policies, in place (ALTER POLICY). Write policies and the
-- signed-in policies are not touched. No DROP, no DELETE, no TRUNCATE, no rows changed.

alter policy "visitors read" on public.cars to anon
  using (is_published);

alter policy "visitors read" on public.car_colors to anon
  using (exists (select 1 from public.cars c where c.id = car_colors.car_id and c.is_published));

alter policy "visitors read" on public.car_photos to anon
  using (exists (select 1 from public.cars c where c.id = car_photos.car_id and c.is_published));

alter policy "visitors read" on public.car_videos to anon
  using (exists (select 1 from public.cars c where c.id = car_videos.car_id and c.is_published));

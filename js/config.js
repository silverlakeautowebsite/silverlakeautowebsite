// Public, browser-safe configuration. Only the publishable key belongs here.
window.SL_CONFIG = {
  SUPABASE_URL: 'https://wrzdssqrcynwjnyywnne.supabase.co',
  SUPABASE_KEY: 'sb_publishable_spsOfeLNfVPZHvAqvteBdQ_bqLNcQ_E',
  PHOTO_BUCKET: 'car-photos',
  // Uploaded car videos (WebM / MP4). The bucket and its limit come from supabase/migrations/20261214120000_car_video_files.sql;
  // keep VIDEO_MAX_MB equal to that bucket's file_size_limit.
  VIDEO_BUCKET: 'car-videos',
  VIDEO_MAX_MB: 50,
  // Currency label shown next to prices (prices themselves come only from the database).
  CURRENCY: { en: 'EGP', ar: 'ج.م' },
  MAX_COMPARE: 3
};

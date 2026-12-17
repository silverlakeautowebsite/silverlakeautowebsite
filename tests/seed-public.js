// Cars for the public-page tests (loaded before tests/fake-supabase.js by tests/serve.mjs at /tests/site/<page>.html).
// The visitor rules are on (FAKE.visitor): drafts are hidden, published cars show whatever their status.
(function () {
  'use strict';
  function id(n) { return 'c0000000-0000-4000-8000-' + ('000000000000' + n).slice(-12); }
  var now = '2026-12-10T10:00:00Z';
  function car(n, o) {
    return Object.assign({ id: id(n), created_at: now, updated_at: now, year: 2025, energy_type: 'EV', is_new: false, is_featured: false,
      is_published: true, power_hp: 300, accel_0_100: 5.9, ev_range_km: 500, total_range_km: null, price: null }, o);
  }
  window.FAKE = {
    visitor: true, latencyMs: 20,
    db: {
      cars: [
        // Sold, and still tagged featured + new with the first sort_order: it must not reach the home page anyway.
        car(1, { slug: 'tesla-model-y', brand: 'Tesla', model: 'Model Y', status: 'sold', is_featured: true, is_new: true, sort_order: 0, price: 2500000 }),
        car(2, { slug: 'byd-seal', brand: 'BYD', model: 'Seal', status: 'in_stock', is_featured: true, is_new: true, sort_order: 1, price: 1900000 }),
        car(3, { slug: 'zeekr-001', brand: 'Zeekr', model: '001', status: 'arriving_soon', sort_order: 2 }),
        // The only car of its brand, and sold: its brand chip shows on the stock page, not in the home brand strip.
        car(4, { slug: 'mercedes-c200', brand: 'Mercedes', model: 'C200', energy_type: 'PHEV', status: 'sold', sort_order: 3 }),
        // A draft: never visible to visitors.
        car(5, { slug: 'deepal-s07', brand: 'Deepal', model: 'S07', status: 'in_stock', is_published: false, sort_order: 4 }),
        // One model in five records. Red and black are separate cars of the same trim (brand/model typed differently);
        // Edition 1 is a second trim with two extra features; the silver car is sold; the Night Edition is a draft.
        car(6, { slug: 'mercedes-eqs', brand: 'Mercedes', model: 'EQS', trim_name: 'AMG Line', status: 'in_stock', sort_order: 5, price: 5000000,
          power_hp: 333, features_en: ['Air suspension', 'Panoramic roof', '360 camera'], features_ar: ['عفشة هوا', 'فتحة سقف بانوراما', 'كاميرا 360'] }),
        car(7, { slug: 'mercedes-eqs-2', brand: ' mercedes ', model: 'eqs  ', trim_name: 'amg line', status: 'in_stock', sort_order: 6, price: 5000000,
          power_hp: 333, features_en: ['Air suspension', 'Panoramic roof', '360 camera'], features_ar: ['عفشة هوا', 'فتحة سقف بانوراما', 'كاميرا 360'] }),
        car(8, { slug: 'mercedes-eqs-edition-1', brand: 'Mercedes', model: 'EQS', trim_name: 'Edition 1', status: 'in_stock', sort_order: 7, price: null,
          power_hp: 516, features_en: ['Air suspension', 'Panoramic roof', '360 camera', 'Massage seats', 'Burmester sound'],
          features_ar: ['عفشة هوا', 'فتحة سقف بانوراما', 'كاميرا 360', 'كراسي مساج', 'صوت برمستر'] }),
        car(9, { slug: 'mercedes-eqs-3', brand: 'Mercedes', model: 'EQS', trim_name: 'AMG Line', status: 'sold', sort_order: 8, price: 5000000, power_hp: 333 }),
        car(10, { slug: 'mercedes-eqs-night', brand: 'Mercedes', model: 'EQS', trim_name: 'Night Edition', status: 'in_stock', is_published: false, sort_order: 9 })
      ],
      car_photos: [1, 2, 3, 4, 5].map(function (n) {
        return { id: 'p' + n, car_id: id(n), color_id: null, storage_path: 'cars/' + id(n) + '/general/1.webp', sort_order: n };
      }).concat([
        { id: 'p6a', car_id: id(6), color_id: 'k6', storage_path: 'cars/eqs/red-1.webp', sort_order: 1 },
        { id: 'p6b', car_id: id(6), color_id: 'k6', storage_path: 'cars/eqs/red-2.webp', sort_order: 2 },
        { id: 'p6c', car_id: id(6), color_id: null, storage_path: 'cars/eqs/red-interior.webp', sort_order: 3 },
        // The black car's photos are not tied to its colour: they are used for its own first colour.
        { id: 'p7a', car_id: id(7), color_id: null, storage_path: 'cars/eqs/black-1.webp', sort_order: 1 },
        { id: 'p7b', car_id: id(7), color_id: null, storage_path: 'cars/eqs/black-2.webp', sort_order: 2 },
        { id: 'p7c', car_id: id(7), color_id: null, storage_path: 'cars/eqs/black-3.webp', sort_order: 3 },
        { id: 'p8a', car_id: id(8), color_id: 'k8', storage_path: 'cars/eqs/white-1.webp', sort_order: 1 },
        { id: 'p9a', car_id: id(9), color_id: 'k9', storage_path: 'cars/eqs/silver-1.webp', sort_order: 1 },
        { id: 'p10a', car_id: id(10), color_id: null, storage_path: 'cars/eqs/night-1.webp', sort_order: 1 }
      ]),
      car_colors: [
        { id: 'k1', car_id: id(1), name_en: 'White', name_ar: 'أبيض', exterior_hex: '#ffffff', is_sold: false, sort_order: 1 },
        { id: 'k6', car_id: id(6), name_en: 'Red', name_ar: 'أحمر', exterior_hex: '#b3121b', interior_hex: '#1a1a1a', is_sold: false, sort_order: 1 },
        { id: 'k7', car_id: id(7), name_en: 'Black', name_ar: 'أسود', exterior_hex: '#111111', interior_hex: '#c8a27a', is_sold: false, sort_order: 1 },
        { id: 'k8', car_id: id(8), name_en: 'White', name_ar: 'أبيض', exterior_hex: '#f4f4f4', interior_hex: '#3a2a1e', is_sold: false, sort_order: 1 },
        { id: 'k9', car_id: id(9), name_en: 'Silver', name_ar: 'فضي', exterior_hex: '#a9adb3', interior_hex: '#111111', is_sold: false, sort_order: 1 },
        { id: 'k10', car_id: id(10), name_en: 'Night Black', name_ar: 'أسود ليلي', exterior_hex: '#000000', is_sold: false, sort_order: 1 }
      ],
      car_videos: [
        { id: 'v1', car_id: id(1), url: 'https://127.0.0.1:1/sold.mp4', title: 'SOLD CAR VIDEO', sort_order: 1 },
        { id: 'v2', car_id: id(2), url: 'https://127.0.0.1:1/seal.mp4', title: 'SEAL VIDEO', sort_order: 2 },
        { id: 'v6', car_id: id(6), url: 'https://127.0.0.1:1/eqs-amg.mp4', title: 'EQS AMG LINE REVIEW', sort_order: 3 },
        { id: 'v8', car_id: id(8), url: 'https://127.0.0.1:1/eqs-ed1.mp4', title: 'EQS EDITION 1 REVIEW', sort_order: 4 },
        { id: 'v10', car_id: id(10), url: 'https://127.0.0.1:1/eqs-night.mp4', title: 'DRAFT VIDEO', sort_order: 5 }
      ],
      site_settings: [{ id: 1, lead_whatsapp: '201000000000', lead_phone: '201000000000' }],
      branches: [{ id: 'b1', name_en: 'Test showroom', name_ar: 'معرض تجربة', whatsapp: '201000000000', phone: '201000000000', sort_order: 1 }]
    }
  };
  // ?cars=card: the car card with full and missing data ('cards' tests; open with &brands=test for the Lynk & Co logo).
  //   Lynk & Co 900: everything filled in, added 3 days ago, a video and a price.
  //   BYD Seal: only power and EV range, added 40 days ago, no price.
  //   Nobrand X1: no photo, no logo (brand not in the list), no year, no type, no specs, no price, added 60 days ago.
  if (typeof location !== 'undefined' && /[?&]cars=card\b/.test(location.search)) {
    var ago = function (days) { return new Date(Date.now() - days * 864e5).toISOString(); };
    FAKE.db.cars = [
      car(20, { slug: 'lynk-co-900', brand: 'Lynk & Co', model: '900', energy_type: 'REEV', status: 'in_stock', sort_order: 0, created_at: ago(3),
        power_hp: 544, accel_0_100: 4.6, ev_range_km: 260, total_range_km: 1300, price: 3200000 }),
      car(21, { slug: 'byd-seal-card', brand: 'BYD', model: 'Seal', status: 'in_stock', sort_order: 1, created_at: ago(40),
        power_hp: 313, accel_0_100: null, ev_range_km: 570, total_range_km: null, price: null }),
      car(22, { slug: 'nobrand-x1', brand: 'Nobrand', model: 'X1', year: null, energy_type: null, status: 'in_stock', sort_order: 2, created_at: ago(60),
        power_hp: null, accel_0_100: null, ev_range_km: null, total_range_km: null, price: null })
    ];
    FAKE.db.car_photos = [{ id: 'p20', car_id: id(20), color_id: null, storage_path: 'cars/' + id(20) + '/general/1.webp', sort_order: 0 },
      { id: 'p21', car_id: id(21), color_id: null, storage_path: 'cars/' + id(21) + '/general/1.webp', sort_order: 0 }];
    FAKE.db.car_colors = [];
    FAKE.db.car_videos = [{ id: 'v20', car_id: id(20), url: 'https://127.0.0.1:1/lynk-900.mp4', title: 'LYNK 900 REVIEW', sort_order: 1 }];
  }
  // ?cars=vfile: uploaded video files ('vfile' tests).
  //   Avatr 12: a video file (storage_path, after the migration) AND a link: the file plays first.
  //   Zeekr 7X: only a link: works as before.
  //   Hongqi EH7: a video file saved before the migration (no storage_path, the url is the file's public address).
  if (typeof location !== 'undefined' && /[?&]cars=vfile\b/.test(location.search)) {
    var vbase = location.origin + '/__offline/storage/v1/object/public/car-videos/';
    FAKE.db.cars = [
      car(30, { slug: 'avatr-12', brand: 'Avatr', model: '12', status: 'in_stock', sort_order: 0 }),
      car(31, { slug: 'zeekr-7x', brand: 'Zeekr', model: '7X', status: 'in_stock', sort_order: 1 }),
      car(32, { slug: 'hongqi-eh7', brand: 'Hongqi', model: 'EH7', status: 'in_stock', sort_order: 2 })
    ];
    FAKE.db.car_photos = [30, 31, 32].map(function (n) { return { id: 'p' + n, car_id: id(n), color_id: null, storage_path: 'cars/' + id(n) + '/general/1.webp', sort_order: 0 }; });
    FAKE.db.car_colors = [];
    FAKE.db.car_videos = [
      { id: 'v30l', car_id: id(30), url: 'https://127.0.0.1:1/avatr-link.mp4', title: null, sort_order: 0, storage_path: null },
      { id: 'v30f', car_id: id(30), url: vbase + 'cars/' + id(30) + '/videos/1-ab.webm', title: null, sort_order: 1, storage_path: 'cars/' + id(30) + '/videos/1-ab.webm' },
      { id: 'v31', car_id: id(31), url: 'https://127.0.0.1:1/zeekr-7x.mp4', title: 'ZEEKR 7X REVIEW', sort_order: 0 },
      { id: 'v32', car_id: id(32), url: vbase + 'cars/' + id(32) + '/videos/2-cd.mp4', title: null, sort_order: 0 }
    ];
  }
  // ?cars=colours: one car with White, Black and Red; only White has its own photos ('colors' tests).
  // ?cars=colours0: the same three colours and no colour photos at all (just tapped in the admin and saved).
  if (typeof location !== 'undefined' && /[?&]cars=colours0?\b/.test(location.search)) {
    var none = /[?&]cars=colours0\b/.test(location.search);
    FAKE.db.cars = [car(40, { slug: 'byd-han', brand: 'BYD', model: 'Han', status: 'in_stock', sort_order: 0 })];
    FAKE.db.car_colors = [
      { id: 'kw', car_id: id(40), name_en: 'White', name_ar: 'أبيض', exterior_hex: '#F4F4F4', is_sold: false, sort_order: 0 },
      { id: 'kb', car_id: id(40), name_en: 'Black', name_ar: 'أسود', exterior_hex: '#111111', is_sold: false, sort_order: 1 },
      { id: 'kr', car_id: id(40), name_en: 'Red', name_ar: 'أحمر', exterior_hex: '#C0262D', is_sold: false, sort_order: 2 }
    ];
    FAKE.db.car_photos = [
      { id: 'g1', car_id: id(40), color_id: null, storage_path: 'cars/han/gen-1.webp', sort_order: 0 },
      { id: 'g2', car_id: id(40), color_id: null, storage_path: 'cars/han/gen-2.webp', sort_order: 1 }
    ].concat(none ? [] : [
      { id: 'w1', car_id: id(40), color_id: 'kw', storage_path: 'cars/han/white-own-1.webp', sort_order: 2 },
      { id: 'w2', car_id: id(40), color_id: 'kw', storage_path: 'cars/han/white-own-2.webp', sort_order: 3 }
    ]);
    FAKE.db.car_videos = [];
  }
  // ?cars=shapes: one car with a portrait (800x1200), a landscape (1200x800) and a square photo ('gallery' tests).
  if (typeof location !== 'undefined' && /[?&]cars=shapes\b/.test(location.search)) {
    FAKE.db.cars = [car(50, { slug: 'shape-car', brand: 'BYD', model: 'Shape', status: 'in_stock', sort_order: 0 }),
      car(51, { slug: 'shape-car-2', brand: 'Zeekr', model: 'Tall', status: 'in_stock', sort_order: 1 })];
    FAKE.db.car_colors = [];
    FAKE.db.car_videos = [];
    FAKE.db.car_photos = [
      { id: 's1', car_id: id(50), color_id: null, storage_path: 'cars/shape/portrait-1.webp', sort_order: 0 },
      { id: 's2', car_id: id(50), color_id: null, storage_path: 'cars/shape/landscape-1.webp', sort_order: 1 },
      { id: 's3', car_id: id(50), color_id: null, storage_path: 'cars/shape/square-1.webp', sort_order: 2 },
      { id: 's4', car_id: id(51), color_id: null, storage_path: 'cars/shape/portrait-2.webp', sort_order: 0 }
    ];
  }
  // About page ('about' tests). ?branch=full: the showroom row has an address, hours and a map link (EN/AR).
  // ?branch=none: no showroom row at all. ?wa=none: no WhatsApp or phone number anywhere.
  if (typeof location !== 'undefined' && /[?&]branch=full\b/.test(location.search)) {
    Object.assign(FAKE.db.branches[0], { address_en: 'Test street 1, Mokattam', address_ar: 'شارع التجربة 1، المقطم',
      hours_en: 'Sat-Thu 10:00-22:00', hours_ar: 'السبت-الخميس 10:00-22:00', map_url: 'https://maps.google.com/?q=test' });
  }
  if (typeof location !== 'undefined' && /[?&]branch=none\b/.test(location.search)) FAKE.db.branches = [];
  if (typeof location !== 'undefined' && /[?&]wa=none\b/.test(location.search)) {
    FAKE.db.site_settings = [{ id: 1 }];
    FAKE.db.branches.forEach(function (b) { b.whatsapp = null; b.phone = null; });
  }
  // ?cars=2: only two cars (both EQS trims, as on the live site), ?cars=0: no cars at all. Used by the 'fleet' tests.
  var m = typeof location === 'undefined' ? null : /[?&]cars=(\d+)/.exec(location.search);   // also read by tests/share-test.mjs in node
  if (m) {
    var keep = m[1] === '0' ? [] : [id(6), id(8)];
    ['cars', 'car_photos', 'car_colors', 'car_videos'].forEach(function (tb) {
      FAKE.db[tb] = FAKE.db[tb].filter(function (r) { return keep.indexOf(tb === 'cars' ? r.id : r.car_id) !== -1; });
    });
  }
})();

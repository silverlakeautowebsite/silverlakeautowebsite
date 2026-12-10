// SilverLake CRM (crm/index.html): leads and clients for the showroom team. Static page + Supabase, like the admin.
// - Same sign-in as /admin (any signed-in, non-anonymous account). Visitors see only the login box.
// - Everything is loaded once after sign-in (a small dealership has hundreds of rows, not millions) and kept in S;
//   every change is written to the database first, then the page is redrawn from S.
// - Dates are Cairo dates. Every word on screen is in STR (English and Egyptian Arabic).
// - Nothing is ever sent automatically: Call and WhatsApp are plain links the person taps.
(function () {
  'use strict';

  var C = window.SL_CONFIG || {};
  var DB_MS = 20000, PAGE = 1000, TZ = 'Africa/Cairo';
  // Touch screens cannot drag cards: there the board shows only "Move to…".
  function TOUCH() { return !!(window.matchMedia && matchMedia('(pointer: coarse)').matches); }
  var STAGES = ['new', 'contacted', 'visit', 'closed', 'lost'];
  var LEAD_STAGES = ['new', 'contacted', 'visit', 'lost'];       // a Closed lead is a client: it lives in Clients, not in Leads
  var SOURCES = ['website_contact', 'website_car', 'walk_in', 'referral', 'social', 'other'];
  var LOST = ['price', 'bought_elsewhere', 'no_answer', 'other'];
  var KINDS = ['call', 'whatsapp', 'visit', 'note'];
  var OUTCOMES = ['answered', 'no_answer', 'interested', 'asked_later', 'not_interested', 'booked_visit'];
  var TPL_KEYS = ['new_lead', 'follow_up', 'after_sale', 'service', 'yearly'];
  var YEARLY = 'Yearly check-in';
  var SHOWROOM = { en: 'SilverLake Auto', ar: 'سيلفر ليك' };

  /* =========================================================================
     Words (one dictionary: English and Egyptian Arabic)
     ========================================================================= */

  var STR = {
    en: {
      skip: 'Skip to content', lang_btn: 'عربي', lang_label: 'Switch to Arabic',
      nav_today: 'Today', nav_leads: 'Leads', nav_board: 'Board', nav_clients: 'Clients', nav_reports: 'Reports', nav_settings: 'Settings',
      sign_in: 'Sign in', sign_out: 'Sign out', login_hint: 'Only for SilverLake Auto staff.', email: 'Email', password: 'Password',
      type_both: 'Please type your email and password.', signing_in: 'Signing in…',
      not_allowed_account: 'This account cannot use the CRM. Ask the owner for the right account.',
      signed_out_again: 'You were signed out. Please sign in again.',
      loading: 'Loading…', cannot_load: 'Cannot load the CRM', cannot_start: 'The page could not load. Check the internet and refresh.',
      try_again: 'Try again', show_details: 'Show details',
      err_offline: 'You are offline. Check the internet and try again.', err_slow: 'This is taking too long. Check the internet and try again.',
      err_login: 'Wrong email or password. Please try again.', err_signed_out: 'Your sign-in has ended. Copy anything you typed, then sign in again.',
      signed_out_bar: 'You were signed out. What you typed is still on this page: copy it, then sign in again.', sign_in_again: 'Sign in again',
      first_title: 'Welcome to the CRM', first_text: 'No leads yet. Enquiries from the website appear here by themselves. You can also add a lead yourself, or add sample data to try things out.',
      first_add: 'Add a lead', first_sample: 'Sample data (Settings)',
      dup_edit_title: 'Another lead has this number', dup_edit_text: '{name} already has this number. Save anyway?', dup_edit_yes: 'Save anyway',
      err_perm: 'This account is not allowed to do this.', err_net: 'Cannot reach the server. Check the internet and try again.',
      err_server: 'The server had a problem. Please try again in a minute.', err_generic: 'Something went wrong. Please try again.',
      err_missing: 'The CRM tables are not ready yet. Ask the owner to finish the setup.',
      not_saved: 'Not saved.', saved: 'Saved.', saving: 'Saving…', save: 'Save', cancel: 'Cancel', no_back: 'No, go back',
      today_word: 'Today', tomorrow_word: 'Tomorrow', yesterday_word: 'Yesterday',
      // Today
      new_today: 'New today', due_today: 'Due today', overdue: 'Overdue',
      waiting_title: 'New leads waiting', waiting_hint: 'Nobody has contacted them yet. Start with these.',
      due_title: 'Follow-ups: today and overdue', nothing_due: 'Nothing due. Nice work.', no_waiting: 'No new leads waiting.',
      call: 'Call', whatsapp: 'WhatsApp', done: 'Done', tomorrow: 'Tomorrow', pick_date: 'Pick a date', open: 'Open',
      snoozed: 'Moved to {date}.', task_done: 'Marked as done.', moved_tomorrow: 'Moved to tomorrow', moved_to: 'Moved to {date}', late_by: '{n} days late', late_1: '1 day late', due_on: 'Due {date}',
      k_follow_up: 'Follow-up', k_after_sale_check: 'After-sale check', k_service_reminder: 'Service reminder', k_custom: 'Task', k_yearly: 'Yearly check-in',
      // Stages, sources, reasons, kinds, outcomes
      st_new: 'New', st_contacted: 'Contacted', st_visit: 'Showroom visit', st_closed: 'Closed ✓', st_lost: 'Lost',
      src_website_contact: 'Website form', src_website_car: 'Website car page', src_walk_in: 'Walk-in', src_referral: 'Referral', src_social: 'Social media', src_other: 'Other',
      lr_price: 'Price', lr_bought_elsewhere: 'Bought elsewhere', lr_no_answer: 'No answer', lr_other: 'Other reason',
      kd_call: 'Call', kd_whatsapp: 'WhatsApp', kd_visit: 'Visit', kd_note: 'Note',
      oc_answered: 'Answered', oc_no_answer: 'No answer', oc_interested: 'Interested', oc_asked_later: 'Asked to call later',
      oc_not_interested: 'Not interested', oc_booked_visit: 'Booked a visit', oc_contacted_again: 'Contacted us again',
      // Leads list
      leads_title: 'Leads', add_lead: 'Add lead', search: 'Search name or phone', f_stage: 'Stage', f_source: 'Source', f_assigned: 'Assigned to',
      f_show: 'Show', all: 'All', show_overdue: 'Overdue follow-up', show_hot: 'Hot (visit, or new in the last 2 days)', show_waiting: 'Never contacted',
      sort: 'Sort', sort_newest: 'Newest first', sort_oldest: 'Oldest first', sort_next: 'Next follow-up', sort_name: 'Name', nobody: 'Nobody',
      last_contact: 'Last contact', next_fu: 'Next follow-up', never: 'Never', none: 'None', n_leads: '{n} leads', one_lead: '1 lead', no_leads: 'No leads match.',
      // Add lead
      new_lead_title: 'Add a lead', f_name: 'Name', f_phone: 'Mobile number', f_email: 'Email', f_car: 'Car of interest', f_budget: 'Budget',
      f_lang: 'Language for messages', f_notes: 'Notes', optional: '(optional)', lang_en: 'English', lang_ar: 'Arabic',
      err_name: 'Please type a name (2 to 80 letters).', err_phone: 'Please type a valid mobile number, for example 010 1234 5678.',
      err_email: 'This email does not look right.',
      dup_warn: 'This number already belongs to {name}.', open_lead: 'Open {name}',
      dup_ask_title: 'This number is already in the CRM', dup_ask_text: '{name} has this number. Open that lead instead of adding a new one?',
      dup_open: 'Open it', dup_add: 'Add a new one anyway', lead_added: 'Lead added.',
      // Lead profile
      back_leads: 'All leads', details: 'Details', save_details: 'Save details', edit_lead: 'Edit lead', date_added: 'Date added', not_set: '–', stage: 'Stage', assigned: 'Assigned to',
      log_title: 'Add a call, visit or note', kind: 'What happened', outcome: 'Result', f_log_notes: 'What was said',
      next_action: 'Next step', next_date: 'Next follow-up', in3: 'In 3 days', next_week: 'Next week', no_date: 'No date',
      add_log: 'Save to timeline', log_saved: 'Saved. Next follow-up: {date}.', log_saved_plain: 'Saved to the timeline.',
      err_log: 'Choose a result or type a note.',
      timeline: 'Timeline', no_timeline: 'Nothing yet.', tasks: 'Tasks', no_tasks: 'No open tasks.', done_n: 'Done ({n})',
      mark_closed: 'Mark as closed', mark_lost: 'Mark as lost', deals_of: 'Deals', created: 'Added {date}', by_website: 'from the website',
      deal_title: 'Close the deal', salesperson: 'Salesperson', car_name: 'Car sold', amount: 'Amount (EGP)', deal_date: 'Date',
      close_btn: 'Close the deal', err_car: 'Please type the car that was sold.', err_amount: 'Please type the amount in numbers.',
      err_date: 'Please choose a date.', deal_saved: 'Deal saved. After-sale reminders were added.',
      lost_title: 'Why was it lost?', lost_btn: 'Mark as lost', err_reason: 'Please choose a reason.', lost_saved: 'Marked as lost.',
      lost_because: 'Lost: {reason}', moved: 'Moved to {stage}.',
      delete_lead: 'Delete this lead', del_title: 'Delete {name}?', del_text: 'Their calls, tasks and deals are deleted too. This cannot be undone.',
      del_yes: 'Yes, delete', deleted: 'Deleted.', lead_not_found: 'Lead not found', lead_gone: 'It may have been deleted.',
      wa_title: 'WhatsApp message', wa_hint: 'Change the message if you like, then open WhatsApp. Nothing is sent until you press Send there.',
      open_wa: 'Open WhatsApp', msg: 'Message', leave_title: 'Leave without saving?', leave_text: 'The details you changed are not saved yet.',
      leave_yes: 'Leave without saving', leave_no: 'Stay', sample: 'Sample',
      demo_no_contact: 'Sample lead with a made-up number: Call and WhatsApp are off.',
      // Board
      board_title: 'Board', move_to: 'Move to…', move_label: 'Move {name} to', days_in: '{n} d in stage', overdue_dot: 'Overdue follow-up',
      drag_hint: 'Drag a card to another column, or use “Move to…” on the card.', drag_hint_touch: 'Tap “Move to…” on a card to change its stage.', show_more: 'Show {n} more ({total} in all)', lost_n: 'Lost ({n})', empty_col: 'Empty',
      // Clients
      clients_title: 'Clients and sales', deals_n: 'Deals', revenue: 'Total sales', export_deals: 'Export sales (CSV)', export_leads: 'Export leads (CSV)',
      no_deals: 'No deals yet.', col_date: 'Date', col_client: 'Client', col_phone: 'Phone', col_car: 'Car', col_amount: 'Amount', col_sales: 'Salesperson',
      col_notes: 'Notes', col_created: 'Added', col_stage: 'Stage', col_source: 'Source', col_lost: 'Lost reason', col_lang: 'Language',
      col_next: 'Next follow-up', col_sample: 'Sample', col_budget: 'Budget', col_email: 'Email', col_assigned: 'Assigned to', col_name: 'Name',
      search_clients: 'Search client, car or phone', yes_word: 'yes', exported: 'File saved: {name}',
      back_clients: 'All clients', client_sale: 'The sale', after_tasks: 'After-sale tasks', no_sale: 'No sale saved.', open_client: 'Open client',
      del_client: 'Delete client', del_client_title: 'Delete {name}?', del_client_text: 'This deletes the client, his sale and his history. This cannot be undone.',
      back_to_lead: 'Move back to lead', back_title: 'Move {name} back to Leads?', back_text: 'He will be removed from Clients and his sale will be deleted.',
      back_yes: 'Yes, move him back', moved_back: 'Moved back to Leads (Contacted).',
      // Reports
      reports_title: 'Reports', reports_hint: 'Live from the CRM. Weeks start on Saturday; all dates are Cairo time.',
      r_week: 'Leads this week', r_month: 'Leads this month', r_conv: 'Conversion rate', r_conv_hint: '{c} closed of {n} leads',
      r_days: 'Average days to close', r_overdue: 'Overdue follow-ups', r_source: 'Leads by source', r_stage: 'Leads by stage',
      r_sales: 'Deals and sales per salesperson', r_months: 'Sales per month (last 6 months)', r_lost: 'Lost reasons', no_data: 'No data yet.',
      deals_word: '{n} deals', deal_1: '1 deal', days_word: '{n} days', unknown: 'Not set',
      // Settings
      settings_title: 'Settings', tpl_title: 'WhatsApp messages',
      tpl_hint: 'These words are filled in for you: {name} first name, {car} the car, {salesperson} the salesperson, {showroom} the showroom name.',
      tpl_new_lead: 'First message to a new lead', tpl_follow_up: 'Follow-up', tpl_after_sale: 'After-sale check (3 days after)',
      tpl_service: 'Service reminder (90 days after)', tpl_yearly: 'Yearly check-in', in_en: 'English', in_ar: 'Arabic',
      save_tpl: 'Save messages', tpl_reset: 'Back to the original messages', err_tpl: 'A message cannot be empty or longer than 600 letters.',
      team_title: 'Team', team_hint: 'Names shown in “Assigned to” and “Salesperson”.', add_name: 'Add a name', remove: 'Remove',
      save_team: 'Save team', err_team: 'Each name must be 1 to 60 letters, with no repeats.', person: 'Name',
      demo_title: 'Sample data', demo_hint: 'About 15 fake leads, with calls, 3 deals and tasks, to try the CRM. Their phone numbers are test numbers (0100 000 00XX). Real leads are never touched.',
      demo_add: 'Add sample data', demo_del: 'Delete all sample data', demo_count: 'Sample leads now: {n}', demo_added: 'Sample data added.',
      demo_exists: 'Sample data is already there. Delete it first to add it again.', demo_del_title: 'Delete all sample data?',
      demo_del_text: 'Only sample rows are deleted ({n} leads and their calls, deals and tasks). Real leads stay as they are.',
      demo_deleted: 'Sample data deleted.', demo_none: 'There is no sample data.'
    },
    ar: {
      skip: 'روح للمحتوى', lang_btn: 'English', lang_label: 'حوّل للإنجليزي',
      nav_today: 'النهارده', nav_leads: 'المهتمين', nav_board: 'المراحل', nav_clients: 'العملاء', nav_reports: 'التقارير', nav_settings: 'الإعدادات',
      sign_in: 'تسجيل الدخول', sign_out: 'خروج', login_hint: 'لفريق سيلفر ليك بس.', email: 'الإيميل', password: 'الباسورد',
      type_both: 'اكتب الإيميل والباسورد.', signing_in: 'بيدخل…',
      not_allowed_account: 'الحساب ده مينفعش يستخدم الـCRM. اسأل صاحب الشغل على الحساب الصح.',
      signed_out_again: 'اتعملك خروج. ادخل تاني.',
      loading: 'بيحمّل…', cannot_load: 'مش قادرين نحمّل الـCRM', cannot_start: 'الصفحة محمّلتش. اتأكد من النت واعمل ريفريش.',
      try_again: 'جرّب تاني', show_details: 'اعرض التفاصيل',
      err_offline: 'إنت مش متصل بالنت. اتأكد من النت وجرّب تاني.', err_slow: 'الموضوع واخد وقت كتير. اتأكد من النت وجرّب تاني.',
      err_login: 'الإيميل أو الباسورد غلط. جرّب تاني.', err_signed_out: 'الدخول بتاعك خلص. انسخ اللي كتبته، وبعدين ادخل تاني.',
      signed_out_bar: 'اتعملك خروج. اللي كتبته لسه موجود في الصفحة: انسخه، وبعدين ادخل تاني.', sign_in_again: 'ادخل تاني',
      first_title: 'أهلاً بيك في الـCRM', first_text: 'لسه مفيش مهتمين. اللي بيبعتوا من الموقع هيظهروا هنا لوحدهم. تقدر كمان تضيف مهتم بنفسك، أو تضيف بيانات تجربة تجرب بيها.',
      first_add: 'ضيف مهتم', first_sample: 'بيانات تجربة (الإعدادات)',
      dup_edit_title: 'فيه مهتم تاني بالرقم ده', dup_edit_text: '{name} عنده الرقم ده. تحفظ برضه؟', dup_edit_yes: 'احفظ برضه',
      err_perm: 'الحساب ده مش مسموح له يعمل كده.', err_net: 'مش قادرين نوصل للسيرفر. اتأكد من النت وجرّب تاني.',
      err_server: 'السيرفر فيه مشكلة. جرّب كمان دقيقة.', err_generic: 'حصلت مشكلة. جرّب تاني.',
      err_missing: 'جداول الـCRM لسه مش جاهزة. اطلب من صاحب الشغل يكمّل التجهيز.',
      not_saved: 'متحفظش.', saved: 'اتحفظ.', saving: 'بيحفظ…', save: 'احفظ', cancel: 'إلغاء', no_back: 'لا، ارجع',
      today_word: 'النهارده', tomorrow_word: 'بكره', yesterday_word: 'امبارح',
      new_today: 'جداد النهارده', due_today: 'مواعيد النهارده', overdue: 'متأخرة',
      waiting_title: 'مهتمين جداد مستنيين', waiting_hint: 'لسه محدش كلمهم. ابدأ بيهم.',
      due_title: 'المتابعات: النهارده واللي اتأخرت', nothing_due: 'مفيش حاجة مستنية. شغل حلو.', no_waiting: 'مفيش مهتمين جداد مستنيين.',
      call: 'اتصل', whatsapp: 'واتساب', done: 'خلصت', tomorrow: 'بكره', pick_date: 'اختار يوم', open: 'افتح',
      snoozed: 'اتأجلت لـ {date}.', task_done: 'اتعلّمت إنها خلصت.', moved_tomorrow: 'اتأجلت لبكره', moved_to: 'اتأجلت لـ {date}', late_by: 'متأخرة {n} أيام', late_1: 'متأخرة يوم', due_on: 'ميعادها {date}',
      k_follow_up: 'متابعة', k_after_sale_check: 'سؤال بعد البيع', k_service_reminder: 'تذكير بالصيانة', k_custom: 'مهمة', k_yearly: 'سؤال كل سنة',
      st_new: 'جديد', st_contacted: 'اتكلمنا معاه', st_visit: 'زيارة المعرض', st_closed: 'اتقفلت ✓', st_lost: 'ضاع',
      src_website_contact: 'فورم الموقع', src_website_car: 'صفحة عربية في الموقع', src_walk_in: 'جه المعرض', src_referral: 'ترشيح', src_social: 'سوشيال ميديا', src_other: 'حاجة تانية',
      lr_price: 'السعر', lr_bought_elsewhere: 'اشترى من مكان تاني', lr_no_answer: 'مبيردش', lr_other: 'سبب تاني',
      kd_call: 'مكالمة', kd_whatsapp: 'واتساب', kd_visit: 'زيارة', kd_note: 'ملاحظة',
      oc_answered: 'رد', oc_no_answer: 'مردش', oc_interested: 'مهتم', oc_asked_later: 'قال كلمني بعدين',
      oc_not_interested: 'مش مهتم', oc_booked_visit: 'حجز زيارة', oc_contacted_again: 'كلمنا تاني',
      leads_title: 'المهتمين', add_lead: 'ضيف مهتم', search: 'دوّر بالاسم أو الرقم', f_stage: 'المرحلة', f_source: 'المصدر', f_assigned: 'مسؤول عنه',
      f_show: 'اعرض', all: 'الكل', show_overdue: 'متابعة متأخرة', show_hot: 'سخن (زيارة، أو جديد من يومين)', show_waiting: 'محدش كلمه لسه',
      sort: 'ترتيب', sort_newest: 'الأحدث الأول', sort_oldest: 'الأقدم الأول', sort_next: 'أقرب متابعة', sort_name: 'الاسم', nobody: 'محدش',
      last_contact: 'آخر كلام', next_fu: 'المتابعة الجاية', never: 'لسه', none: 'مفيش', n_leads: '{n} مهتم', one_lead: 'مهتم واحد', no_leads: 'مفيش نتايج.',
      new_lead_title: 'ضيف مهتم جديد', f_name: 'الاسم', f_phone: 'رقم الموبايل', f_email: 'الإيميل', f_car: 'العربية اللي عاجباه', f_budget: 'الميزانية',
      f_lang: 'لغة الرسايل', f_notes: 'ملاحظات', optional: '(اختياري)', lang_en: 'إنجليزي', lang_ar: 'عربي',
      err_name: 'اكتب اسم (من 2 لـ 80 حرف).', err_phone: 'اكتب رقم موبايل صح، زي 010 1234 5678.',
      err_email: 'الإيميل ده شكله مش مظبوط.',
      dup_warn: 'الرقم ده بتاع {name}.', open_lead: 'افتح {name}',
      dup_ask_title: 'الرقم ده موجود قبل كده', dup_ask_text: '{name} عنده الرقم ده. تفتحه بدل ما تضيف واحد جديد؟',
      dup_open: 'افتحه', dup_add: 'ضيف واحد جديد برضه', lead_added: 'اتضاف.',
      back_leads: 'كل المهتمين', details: 'البيانات', save_details: 'احفظ البيانات', edit_lead: 'عدّل بيانات المهتم', date_added: 'اتضاف يوم', not_set: '–', stage: 'المرحلة', assigned: 'مسؤول عنه',
      log_title: 'سجّل مكالمة أو زيارة أو ملاحظة', kind: 'إيه اللي حصل', outcome: 'النتيجة', f_log_notes: 'اتقال إيه',
      next_action: 'الخطوة الجاية', next_date: 'المتابعة الجاية', in3: 'بعد 3 أيام', next_week: 'الأسبوع الجاي', no_date: 'من غير ميعاد',
      add_log: 'سجّل', log_saved: 'اتسجل. المتابعة الجاية: {date}.', log_saved_plain: 'اتسجل.',
      err_log: 'اختار النتيجة أو اكتب ملاحظة.',
      timeline: 'اللي حصل', no_timeline: 'لسه مفيش حاجة.', tasks: 'المهام', no_tasks: 'مفيش مهام مفتوحة.', done_n: 'خلصت ({n})',
      mark_closed: 'اتقفلت البيعة', mark_lost: 'ضاع', deals_of: 'البيعات', created: 'اتضاف {date}', by_website: 'من الموقع',
      deal_title: 'قفل البيعة', salesperson: 'البياع', car_name: 'العربية اللي اتباعت', amount: 'المبلغ (جنيه)', deal_date: 'التاريخ',
      close_btn: 'اقفل البيعة', err_car: 'اكتب العربية اللي اتباعت.', err_amount: 'اكتب المبلغ بالأرقام.',
      err_date: 'اختار تاريخ.', deal_saved: 'البيعة اتسجلت، واتضافت تذكيرات ما بعد البيع.',
      lost_title: 'ضاع ليه؟', lost_btn: 'علّمه ضاع', err_reason: 'اختار السبب.', lost_saved: 'اتعلّم إنه ضاع.',
      lost_because: 'ضاع: {reason}', moved: 'اتنقل لـ «{stage}».',
      delete_lead: 'امسح المهتم ده', del_title: 'تمسح {name}؟', del_text: 'المكالمات والمهام والبيعات بتاعته هتتمسح كمان. مينفعش ترجعها.',
      del_yes: 'أيوه، امسح', deleted: 'اتمسح.', lead_not_found: 'مش لاقيين المهتم ده', lead_gone: 'ممكن يكون اتمسح.',
      wa_title: 'رسالة واتساب', wa_hint: 'عدّل الرسالة لو حابب، وبعدين افتح واتساب. مفيش حاجة بتتبعت غير لما تدوس إرسال هناك.',
      open_wa: 'افتح واتساب', msg: 'الرسالة', leave_title: 'تخرج من غير ما تحفظ؟', leave_text: 'البيانات اللي غيرتها لسه متحفظتش.',
      leave_yes: 'اخرج من غير حفظ', leave_no: 'خليني', sample: 'تجربة',
      demo_no_contact: 'ده مهتم تجربة برقم وهمي: الاتصال والواتساب مقفولين.',
      board_title: 'المراحل', move_to: 'انقل لـ…', move_label: 'انقل {name} لـ', days_in: '{n} يوم في المرحلة', overdue_dot: 'متابعة متأخرة',
      drag_hint: 'اسحب الكارت لعمود تاني، أو استخدم «انقل لـ…» اللي في الكارت.', drag_hint_touch: 'دوس «انقل لـ…» اللي في الكارت عشان تغيّر مرحلته.', show_more: 'اعرض {n} كمان (الكل {total})', lost_n: 'ضاع ({n})', empty_col: 'فاضي',
      clients_title: 'العملاء والمبيعات', deals_n: 'البيعات', revenue: 'إجمالي المبيعات', export_deals: 'نزّل المبيعات (CSV)', export_leads: 'نزّل المهتمين (CSV)',
      no_deals: 'لسه مفيش بيعات.', col_date: 'التاريخ', col_client: 'العميل', col_phone: 'الموبايل', col_car: 'العربية', col_amount: 'المبلغ', col_sales: 'البياع',
      col_notes: 'ملاحظات', col_created: 'اتضاف', col_stage: 'المرحلة', col_source: 'المصدر', col_lost: 'سبب الضياع', col_lang: 'اللغة',
      col_next: 'المتابعة الجاية', col_sample: 'تجربة', col_budget: 'الميزانية', col_email: 'الإيميل', col_assigned: 'مسؤول عنه', col_name: 'الاسم',
      search_clients: 'دوّر بالعميل أو العربية أو الرقم', yes_word: 'أيوه', exported: 'الملف اتحفظ: {name}',
      back_clients: 'كل العملاء', client_sale: 'البيعة', after_tasks: 'مهام ما بعد البيع', no_sale: 'مفيش بيعة متسجلة.', open_client: 'افتح العميل',
      del_client: 'امسح العميل', del_client_title: 'تمسح {name}؟', del_client_text: 'ده هيمسح العميل وبيعته وكل اللي حصل معاه. مينفعش ترجعه تاني.',
      back_to_lead: 'رجّعه مهتم', back_title: 'ترجّع {name} للمهتمين؟', back_text: 'هيتشال من العملاء، والبيعة بتاعته هتتمسح.',
      back_yes: 'أيوه، رجّعه', moved_back: 'رجع للمهتمين («اتكلمنا معاه»).',
      reports_title: 'التقارير', reports_hint: 'أرقام لحظية من الـCRM. الأسبوع بيبدأ يوم السبت، وكل المواعيد بتوقيت القاهرة.',
      r_week: 'مهتمين الأسبوع ده', r_month: 'مهتمين الشهر ده', r_conv: 'نسبة البيع', r_conv_hint: '{c} اتقفلوا من {n}',
      r_days: 'متوسط أيام القفل', r_overdue: 'متابعات متأخرة', r_source: 'المهتمين حسب المصدر', r_stage: 'المهتمين حسب المرحلة',
      r_sales: 'البيعات والمبيعات لكل بياع', r_months: 'المبيعات كل شهر (آخر 6 شهور)', r_lost: 'أسباب الضياع', no_data: 'لسه مفيش بيانات.',
      deals_word: '{n} بيعات', deal_1: 'بيعة واحدة', days_word: '{n} يوم', unknown: 'مش متحدد',
      settings_title: 'الإعدادات', tpl_title: 'رسايل الواتساب',
      tpl_hint: 'الكلمات دي بتتملى لوحدها: {name} الاسم الأول، {car} العربية، {salesperson} البياع، {showroom} اسم المعرض.',
      tpl_new_lead: 'أول رسالة لمهتم جديد', tpl_follow_up: 'متابعة', tpl_after_sale: 'سؤال بعد البيع (بعد 3 أيام)',
      tpl_service: 'تذكير بالصيانة (بعد 90 يوم)', tpl_yearly: 'سؤال كل سنة', in_en: 'إنجليزي', in_ar: 'عربي',
      save_tpl: 'احفظ الرسايل', tpl_reset: 'رجّع الرسايل الأصلية', err_tpl: 'الرسالة مينفعش تبقى فاضية أو أطول من 600 حرف.',
      team_title: 'الفريق', team_hint: 'الأسماء اللي بتظهر في «مسؤول عنه» و«البياع».', add_name: 'ضيف اسم', remove: 'شيل',
      save_team: 'احفظ الفريق', err_team: 'كل اسم من 1 لـ 60 حرف ومن غير تكرار.', person: 'الاسم',
      demo_title: 'بيانات تجربة', demo_hint: 'حوالي 15 مهتم وهمي بمكالمات و3 بيعات ومهام، تجرّب بيهم الـCRM. أرقامهم أرقام تجربة (0100 000 00XX). البيانات الحقيقية مش بتتلمس.',
      demo_add: 'ضيف بيانات التجربة', demo_del: 'امسح كل بيانات التجربة', demo_count: 'مهتمين التجربة دلوقتي: {n}', demo_added: 'بيانات التجربة اتضافت.',
      demo_exists: 'بيانات التجربة موجودة. امسحها الأول لو عايز تضيفها تاني.', demo_del_title: 'تمسح كل بيانات التجربة؟',
      demo_del_text: 'هيتمسح بيانات التجربة بس ({n} مهتم بمكالماتهم وبيعاتهم ومهامهم). الحقيقي هيفضل زي ما هو.',
      demo_deleted: 'بيانات التجربة اتمسحت.', demo_none: 'مفيش بيانات تجربة.'
    }
  };

  // Ready WhatsApp messages (the owner can change them in Settings). {name} {car} {salesperson} {showroom} are filled in.
  var TPL_DEFAULT = {
    en: {
      new_lead: 'Hello {name}, this is {salesperson} from {showroom}. Thank you for your interest in {car}. When is a good time to talk?',
      follow_up: 'Hello {name}, {salesperson} from {showroom} here. Just checking in about {car}. Any questions I can answer?',
      after_sale: 'Hello {name}, thank you for choosing {showroom}! How is your {car} so far? We are here for anything you need.',
      service: 'Hello {name}, it is almost time for your {car} service check. Would you like us to book it for you?',
      yearly: 'Hello {name}, one year with your {car}! Thank you for being with {showroom}. Is there anything we can help with?'
    },
    ar: {
      new_lead: 'أهلاً يا {name}، معاك {salesperson} من {showroom}. شكراً لاهتمامك بـ {car}. إمتى وقت مناسب نتكلم؟',
      follow_up: 'أهلاً يا {name}، معاك {salesperson} من {showroom}. حبيت أطمن بخصوص {car}. عندك أي سؤال؟',
      after_sale: 'أهلاً يا {name}، شكراً إنك اخترت {showroom}! إيه أخبار {car} معاك؟ إحنا موجودين لأي حاجة تحتاجها.',
      service: 'أهلاً يا {name}، قرب ميعاد صيانة {car}. تحب نحجزلك ميعاد؟',
      yearly: 'أهلاً يا {name}، كملت سنة مع {car}! شكراً إنك معانا في {showroom}. نقدر نساعدك في أي حاجة؟'
    }
  };

  /* =========================================================================
     State and start-up
     ========================================================================= */

  var S = {
    user: null, lang: 'en', leads: [], calls: [], deals: [], tasks: [], cars: [], settings: {}, loadedAt: 0,
    hash: '', dirty: false, ignoreHash: false, busy: false,
    f: { q: '', stage: '', source: '', assigned: '', show: '', sort: 'newest' }, cq: '', more: {}, moved: {}
  };

  function byId(id) { return document.getElementById(id); }
  var app = byId('app'), tabs = byId('tabs'), tabsWrap = byId('tabs-wrap'), signoutBtn = byId('signout'), langBtn = byId('lang');

  // The sign-in lasts only while this tab is open (sessionStorage): closing the tab or the browser means typing the
  // email and password again. Sign-ins saved for good in localStorage by older versions are removed, so they stop working.
  // While the tab stays open the sign-in is still renewed quietly (autoRefreshToken).
  var tabStore = null;
  try { tabStore = window.sessionStorage; tabStore.getItem('sl_probe'); } catch (e) { tabStore = null; }
  try {
    for (var li = localStorage.length - 1; li >= 0; li--) {
      var lk = localStorage.key(li);
      if (lk && (/^sb-.*-auth-token/.test(lk) || /^sl_admin_auth/.test(lk))) localStorage.removeItem(lk);
    }
  } catch (e) { /* storage blocked: nothing saved there anyway */ }

  var sb = null;
  try {
    sb = window.supabase.createClient(C.SUPABASE_URL, C.SUPABASE_KEY, {
      auth: { persistSession: !!tabStore, storage: tabStore || undefined, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'sl_admin_auth' }
    });
  } catch (e) { sb = null; }

  /* =========================================================================
     Helpers
     ========================================================================= */

  function esc(v) {
    if (v === null || v === undefined) return '';
    return String(v).replace(/[&<>"'`]/g, function (c) {
      return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;', '`': '&#96;' }[c];
    });
  }
  function has(v) { return v !== null && v !== undefined && String(v).trim() !== ''; }
  function t(k, vars) {
    var s = STR[S.lang][k];
    if (s === undefined) s = STR.en[k];
    if (s === undefined) s = k;
    return vars ? s.replace(/\{(\w+)\}/g, function (m, n) { return Object.prototype.hasOwnProperty.call(vars, n) ? vars[n] : m; }) : s;
  }
  function arrow(dir) { return (dir > 0) === (S.lang === 'ar') ? '←' : '→'; }   // dir -1: back, +1: forward, in the reading direction
  function plural(n, oneKey, manyKey) { return n === 1 ? t(oneKey) : t(manyKey, { n: n }); }
  function nowIso() { return new Date().toISOString(); }

  function withTimeout(p, ms) {
    var timer;
    return Promise.race([
      Promise.resolve(p),
      new Promise(function (_, reject) { timer = setTimeout(function () { reject(new Error('timeout')); }, ms || DB_MS); })
    ]).finally(function () { clearTimeout(timer); });
  }

  // Runs a Supabase query with a time limit and throws its error, so callers need one catch.
  // An expired sign-in (for example after the laptop slept) is refreshed once and the same request is sent again:
  // a 401 answer means the database did nothing, so sending it again cannot save anything twice.
  function isAuthErr(e, status) {
    var m = String((e && e.message) || '').toLowerCase();
    return status === 401 || (e && (e.code === 'PGRST301' || e.code === 'PGRST303')) || m.indexOf('jwt') >= 0;
  }
  function q(builder, ms) {
    var send = function () {
      return withTimeout(builder, ms).then(function (r) {
        if (r && r.error) { var e = r.error; if (isAuthErr(e, r.status)) e.authExpired = true; throw e; }
        return r ? r.data : null;
      });
    };
    return send().catch(function (e) {
      if (!e || !e.authExpired || !sb.auth.refreshSession) throw e;
      return withTimeout(sb.auth.refreshSession()).then(function (r) {
        if (!r || r.error || !r.data || !r.data.session) {
          var out = new Error('signed out'); out.signedOut = true;
          S.signedOut = true; setTimeout(signedOutNow, 0);
          throw out;
        }
        return send();
      }, function () { throw e; });
    });
  }

  // The technical text behind an error, for the small "Show details" line.
  function techText(e) {
    if (!e) return '';
    if (typeof e !== 'object') return String(e).slice(0, 600);
    var parts = [];
    if (e.name) parts.push(e.name);
    if (e.message !== undefined && e.message !== '') parts.push('message: ' + e.message);
    if (e.code) parts.push('code: ' + e.code);
    if (e.status || e.statusCode) parts.push('status: ' + (e.status || e.statusCode));
    if (e.details) parts.push('details: ' + e.details);
    if (e.hint) parts.push('hint: ' + e.hint);
    if (!parts.length) { try { parts.push(JSON.stringify(e)); } catch (x) { parts.push(String(e)); } }
    return parts.join(' · ').slice(0, 600);
  }
  function detailsHtml(e) {
    var s = techText(e);
    return s ? '<details class="ad-details"><summary>' + esc(t('show_details')) + '</summary><code>' + esc(s) + '</code></details>' : '';
  }

  function friendly(err) {
    var m = String((err && (err.message || err.error_description || err.error)) || err || '').toLowerCase();
    var code = err && (err.code || err.statusCode);
    if (navigator.onLine === false) return t('err_offline');
    if (m === 'timeout') return t('err_slow');
    if (m.indexOf('invalid login') >= 0 || m.indexOf('invalid credentials') >= 0) return t('err_login');
    if ((err && err.signedOut) || m.indexOf('jwt') >= 0 || m.indexOf('not authenticated') >= 0 || code === 'PGRST301' || code === 'PGRST303') return t('err_signed_out');
    if (code === '42P01' || code === 'PGRST205' || m.indexOf('does not exist') >= 0 || m.indexOf('could not find the table') >= 0) return t('err_missing');
    if (code === '42501' || m.indexOf('row-level security') >= 0 || m.indexOf('permission') >= 0) return t('err_perm');
    if (m.indexOf('failed to fetch') >= 0 || m.indexOf('network') >= 0 || m.indexOf('load failed') >= 0) return t('err_net');
    if (Number(err && err.status) >= 500) return t('err_server');
    return t('err_generic');
  }

  var toastTimer = null;
  function toast(msg, bad) {
    var el = byId('toast');
    el.textContent = msg;
    el.classList.toggle('bad', !!bad);
    el.hidden = false;
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.hidden = true; }, bad ? 6000 : 2600);
  }
  // A failed write: a short toast; the details are in the console-free "Show details" of the form when there is one.
  function failed(e, errEl) {
    if (errEl) { errEl.innerHTML = esc(friendly(e)) + detailsHtml(e); errEl.hidden = false; }
    toast(friendly(e), true);
  }

  // Resolves true only when the person presses the "yes" button.
  function ask(o) {
    return new Promise(function (resolve) {
      var d = byId('ask');
      d.innerHTML = '<form method="dialog" class="ask-box">' +
        '<h2>' + esc(o.title) + '</h2>' + (o.text ? '<p>' + esc(o.text) + '</p>' : '') +
        '<div class="ask-btns">' +
          '<button type="submit" value="no" class="btn btn-ghost ad-big">' + esc(o.no || t('no_back')) + '</button>' +
          '<button type="submit" value="yes" class="btn ' + (o.danger ? 'ad-btn-danger' : 'btn-wa') + ' ad-big">' + esc(o.yes) + '</button>' +
        '</div></form>';
      d.returnValue = '';
      d.addEventListener('close', function done() { d.removeEventListener('close', done); resolve(d.returnValue === 'yes'); afterDialog(); });
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
      var noBtn = d.querySelector('button[value="no"]');
      if (noBtn) noBtn.focus();
    });
  }

  // A box with fields. o.check(form) returns { error } to keep it open, or { values } to close.
  // o.run(values) (optional) saves while the box stays open; a failure shows in the box. Resolves values, or null.
  function formBox(o) {
    return new Promise(function (resolve) {
      var d = byId('box');
      var result = null;
      d.innerHTML = '<form class="ask-box" novalidate>' +
        '<h2 id="box-title">' + esc(o.title) + '</h2>' + (o.text ? '<p class="ad-hint">' + esc(o.text) + '</p>' : '') +
        o.body +
        '<div class="ad-error" id="box-error" role="alert" hidden></div>' +
        '<div class="ask-btns">' +
          '<button type="button" class="btn btn-ghost ad-big" data-box="cancel">' + esc(t('cancel')) + '</button>' +
          '<button type="submit" class="btn ' + (o.danger ? 'ad-btn-danger' : 'btn-wa') + ' ad-big" id="box-yes">' + esc(o.yes) + '</button>' +
        '</div></form>';
      d.setAttribute('aria-labelledby', 'box-title');
      var form = d.querySelector('form'), errEl = byId('box-error'), yes = byId('box-yes');
      var cancelBtn = form.querySelector('[data-box="cancel"]');
      cancelBtn.addEventListener('click', function () { if (!yes.disabled) d.close(); });
      d.oncancel = function (e) { if (yes.disabled) e.preventDefault(); };            // Escape while saving: keep the box
      form.addEventListener('submit', function (e) {
        e.preventDefault();
        if (yes.disabled) return;
        var r = o.check(form);
        if (r.error) { errEl.textContent = r.error; errEl.hidden = false; return; }
        errEl.hidden = true;
        if (!o.run) { result = r.values; d.close(); return; }
        var old = yes.textContent;
        yes.disabled = true; cancelBtn.disabled = true; yes.textContent = t('saving');
        o.run(r.values).then(function () { yes.disabled = false; result = r.values; d.close(); }, function (err) {
          yes.disabled = false; cancelBtn.disabled = false; yes.textContent = old;
          errEl.innerHTML = esc(friendly(err)) + detailsHtml(err); errEl.hidden = false;
        });
      });
      d.addEventListener('close', function done() { d.removeEventListener('close', done); d.oncancel = null; resolve(result); afterDialog(); });
      if (d.open) d.close();
      if (typeof d.showModal === 'function') d.showModal(); else d.setAttribute('open', '');
      if (o.onOpen) o.onOpen(form);
      var first = form.querySelector('input:not([type=hidden]):not([type=radio]), select, textarea');
      if (first) first.focus();
    });
  }

  function dialogOpen() { return byId('box').open || byId('ask').open; }
  function boxSaving() { var y = byId('box-yes'); return byId('box').open && y && y.disabled; }
  // Signed out while a box was open or text was typed: the page stays, with a bar to sign in again.
  function afterDialog() {
    setTimeout(function () { if (S.signedOut && !dialogOpen()) signedOutNow(); }, 0);
  }
  function signedOutNow() {
    if (!S.user) return;
    if (dialogOpen()) { S.signedOut = true; return; }
    if (S.dirty) {
      S.signedOut = true;
      if (!byId('signed-out-bar')) {
        app.insertAdjacentHTML('afterbegin', '<div class="ad-error crm-outbar" id="signed-out-bar" role="alert">' + esc(t('signed_out_bar')) +
          ' <button type="button" class="btn btn-wa btn-sm" data-act="relogin">' + esc(t('sign_in_again')) + '</button></div>');
      }
      return;
    }
    S.signedOut = false;
    S.dirty = false;
    showLogin(t('signed_out_again'));
  }

  // A control about to be disabled loses the keyboard: remember it, so the redraw can put the keyboard back near it.
  function keepFocus(el) { if (el && el === document.activeElement) S.lastFocus = focusKey(el); }
  function setBusy(btn, text) {
    if (!btn) return function () {};
    keepFocus(btn);
    var old = btn.innerHTML;
    btn.disabled = true;
    btn.textContent = text || t('saving');
    return function () { if (btn.isConnected) { btn.disabled = false; btn.innerHTML = old; } };
  }

  /* ---------- Cairo dates ---------- */

  var dayFmt = new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' });
  function cairoDay(d) { return d ? dayFmt.format(new Date(d)) : ''; }          // 'YYYY-MM-DD' in Cairo
  function today() { return dayFmt.format(new Date()); }
  function addDays(day, n) {
    var p = day.split('-').map(Number);
    return new Date(Date.UTC(p[0], p[1] - 1, p[2] + n)).toISOString().slice(0, 10);
  }
  function daysBetween(a, b) { return Math.round((Date.parse(b + 'T00:00:00Z') - Date.parse(a + 'T00:00:00Z')) / 864e5); }
  function dayToTs(day) { return day + 'T07:00:00.000Z'; }                      // 9-10 am in Cairo, so its Cairo date is that day
  function locale() { return S.lang === 'ar' ? 'ar-EG-u-nu-latn' : 'en-GB'; }
  function fmtDay(day) {
    if (!day) return '';
    var o = { timeZone: 'UTC', day: 'numeric', month: 'short' };
    if (day.slice(0, 4) !== today().slice(0, 4)) o.year = 'numeric';
    return new Intl.DateTimeFormat(locale(), o).format(new Date(day + 'T12:00:00Z'));
  }
  function relDay(day) {
    if (!day) return '';
    var n = daysBetween(today(), day);
    return n === 0 ? t('today_word') : n === 1 ? t('tomorrow_word') : n === -1 ? t('yesterday_word') : fmtDay(day);
  }
  function fmtWhen(iso) {
    if (!iso) return '';
    var time = new Intl.DateTimeFormat(locale(), { timeZone: TZ, hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
    return relDay(cairoDay(iso)) + ' · ' + time;
  }
  function weekStart(day) {                                                     // Saturday
    var dow = new Date(day + 'T12:00:00Z').getUTCDay();
    return addDays(day, -((dow + 1) % 7));
  }

  function money(n) {
    if (!has(n) || !isFinite(Number(n))) return '';
    return new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 }).format(Number(n)) + ' ' + (S.lang === 'ar' ? 'ج.م' : 'EGP');
  }
  function pct(a, b) { return b ? Math.round(a / b * 100) : 0; }

  /* ---------- Phones (Egyptian mobiles as 01XXXXXXXXX; other countries as +digits) ---------- */

  function normPhone(raw) {
    var s = String(raw || '').trim();
    if (!s || s.length > 25 || /[^0-9٠-٩۰-۹+()\s.\-]/.test(s)) return '';
    s = s.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x660); })
         .replace(/[۰-۹]/g, function (c) { return String(c.charCodeAt(0) - 0x6F0); });
    var plus = /^\+/.test(s);
    var d = s.replace(/\D/g, '');
    if (/^00/.test(d)) { plus = true; d = d.slice(2); }
    if (/^201\d{9}$/.test(d)) d = '0' + d.slice(2);
    else if (!plus && /^1[0125]\d{8}$/.test(d)) d = '0' + d;
    if (/^01[0125]\d{8}$/.test(d)) return d;
    if (plus && !/^20/.test(d) && d.length >= 8 && d.length <= 15) return '+' + d;
    return '';
  }
  function intlDigits(p) { return p.charAt(0) === '+' ? p.slice(1) : '2' + p; }
  function telHref(p) { return p ? 'tel:+' + intlDigits(p) : ''; }
  function waHref(p, text) { return p ? 'https://wa.me/' + intlDigits(p) + (text ? '?text=' + encodeURIComponent(text) : '') : ''; }
  function showPhone(p) {
    if (/^01\d{9}$/.test(p || '')) return p.slice(0, 3) + ' ' + p.slice(3, 7) + ' ' + p.slice(7);
    return p || '';
  }

  /* ---------- Data helpers ---------- */

  // IX: built at the start of one drawing and dropped at its end, so it can never be out of date.
  var IX = null;
  function group(list, key) { var o = {}; list.forEach(function (x) { (o[x[key]] = o[x[key]] || []).push(x); }); return o; }
  function indexed(fn) {
    return function () {
      if (IX) return fn.apply(this, arguments);
      IX = { leads: group(S.leads, 'id'), calls: group(S.calls, 'lead_id'), tasks: group(S.tasks, 'lead_id'), deals: group(S.deals, 'lead_id'), sc: {}, ot: {} };
      Object.keys(IX.calls).forEach(function (k) { IX.calls[k].sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; }); });
      try { return fn.apply(this, arguments); } finally { IX = null; }
    };
  }
  function leadById(id) {
    if (IX) return (IX.leads[id] || [])[0] || null;
    for (var i = 0; i < S.leads.length; i++) if (S.leads[i].id === id) return S.leads[i];
    return null;
  }
  function callsOf(id) {
    if (IX) return IX.calls[id] || [];
    return S.calls.filter(function (c) { return c.lead_id === id; }).sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });
  }
  function tasksOf(id) { return IX ? (IX.tasks[id] || []) : S.tasks.filter(function (x) { return x.lead_id === id; }); }
  function dealsOf(id) { return (IX ? (IX.deals[id] || []).slice() : S.deals.filter(function (d) { return d.lead_id === id; })).sort(function (a, b) { return a.deal_date < b.deal_date ? 1 : -1; }); }
  function openTasks(id) {
    if (IX && IX.ot[id]) return IX.ot[id];
    var out = tasksOf(id).filter(function (x) { return !x.done; }).sort(function (a, b) { return a.due_date < b.due_date ? -1 : 1; });
    if (IX) IX.ot[id] = out;
    return out;
  }
  function staffContacts(id) {
    if (IX && IX.sc[id]) return IX.sc[id];
    var out = callsOf(id).filter(function (c) { return c.created_by !== 'website' && c.kind !== 'note'; });
    if (IX) IX.sc[id] = out;
    return out;
  }
  function lastContact(l) { var c = staffContacts(l.id)[0]; return c ? c.created_at : null; }
  function isWaiting(l) { return l.stage === 'new' && !staffContacts(l.id).length; }
  function nextDay(l) { var x = openTasks(l.id)[0]; return x ? x.due_date : (l.next_followup_at ? cairoDay(l.next_followup_at) : ''); }
  function isOverdue(l) { var d = today(); return openTasks(l.id).some(function (x) { return x.due_date < d; }); }
  function outcomeLabel(o) { return STR.en['oc_' + o] ? t('oc_' + o) : o; }
  function isHot(l) { return l.stage === 'visit' || (l.stage === 'new' && daysBetween(cairoDay(l.created_at), today()) <= 2); }
  function stageLabel(s) { return t('st_' + s); }
  function leadHref(l) { return (l && l.stage === 'closed' ? '#/client/' : '#/lead/') + (l ? l.id : ''); }
  function taskLabel(x) { return x.kind === 'custom' && String(x.note || '').indexOf(YEARLY) === 0 ? t('k_yearly') : t('k_' + x.kind); }
  function sorted(list) { return list.slice().sort(function (a, b) { return a.localeCompare(b, S.lang); }); }

  // Names for "Assigned to" and "Salesperson": the team list, plus any name already used.
  function teamNames() {
    var names = ((S.settings.team && S.settings.team.names) || []).slice();
    S.leads.forEach(function (l) { if (has(l.assigned_to) && names.indexOf(l.assigned_to) < 0) names.push(l.assigned_to); });
    S.deals.forEach(function (d) { if (has(d.salesperson) && names.indexOf(d.salesperson) < 0) names.push(d.salesperson); });
    return names;
  }
  // Published cars, for the "car" boxes (typing any other car is fine too).
  function carNames() {
    var seen = {}, out = [];
    S.cars.forEach(function (c) {
      var n = [c.brand, c.model, c.trim_name].filter(has).join(' ').replace(/\s+/g, ' ').trim();
      if (n && !seen[n.toLowerCase()]) { seen[n.toLowerCase()] = 1; out.push(n); }
    });
    return out;
  }
  function carList(id) { return '<datalist id="' + (id || 'car-list') + '">' + carNames().map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist>'; }

  function templates() {
    var saved = S.settings.templates || {};
    var out = { en: {}, ar: {} };
    ['en', 'ar'].forEach(function (l) {
      TPL_KEYS.forEach(function (k) { out[l][k] = has(saved[l] && saved[l][k]) ? saved[l][k] : TPL_DEFAULT[l][k]; });
    });
    return out;
  }
  function tplFor(task) {
    if (!task) return 'follow_up';
    if (task.kind === 'after_sale_check') return 'after_sale';
    if (task.kind === 'service_reminder') return 'service';
    if (task.kind === 'custom' && String(task.note || '').indexOf(YEARLY) === 0) return 'yearly';
    return 'follow_up';
  }
  // The ready message for a lead, in the lead's own language.
  function message(l, key) {
    var lang = l.language === 'en' ? 'en' : 'ar';
    var deal = dealsOf(l.id)[0];
    var afterSale = key === 'after_sale' || key === 'service' || key === 'yearly';
    var car = (afterSale && deal && deal.car_name) || l.car_interest || (deal && deal.car_name) || (lang === 'ar' ? 'العربية' : 'the car');
    var vars = {
      name: String(l.name || '').trim().split(/\s+/)[0] || l.name,
      car: car,
      salesperson: (afterSale && deal && deal.salesperson) || l.assigned_to || (lang === 'ar' ? 'فريق سيلفر ليك' : 'the SilverLake team'),
      showroom: SHOWROOM[lang]
    };
    return templates()[lang][key].replace(/\{(\w+)\}/g, function (m, k) { return Object.prototype.hasOwnProperty.call(vars, k) ? vars[k] : m; });
  }

  /* =========================================================================
     Loading and writing
     ========================================================================= */

  function all(table) {
    var out = [];
    function page(from) {
      return q(sb.from(table).select('*').order('created_at', { ascending: true }).range(from, from + PAGE - 1)).then(function (rows) {
        rows = rows || [];
        out = out.concat(rows);
        return rows.length === PAGE ? page(from + PAGE) : out;
      });
    }
    return page(0);
  }

  function loadAll() {
    return Promise.all([
      all('crm_leads'), all('crm_calls'), all('crm_deals'), all('crm_tasks'),
      q(sb.from('crm_settings').select('*')),
      q(sb.from('cars').select('brand,model,trim_name,is_published').eq('is_published', true)).catch(function () { return []; })
    ]).then(function (r) {
      S.leads = r[0]; S.calls = r[1]; S.deals = r[2]; S.tasks = r[3];
      S.settings = {};
      (r[4] || []).forEach(function (row) { S.settings[row.key] = row.value; });
      S.cars = r[5] || [];
      S.loadedAt = Date.now();
      S.day = today();
    });
  }

  function replaceRow(list, row) {
    for (var i = 0; i < list.length; i++) if (list[i].id === row.id) { list[i] = row; return row; }
    list.push(row);
    return row;
  }
  function tableList(table) { return { crm_leads: S.leads, crm_calls: S.calls, crm_deals: S.deals, crm_tasks: S.tasks }[table]; }
  function upd(table, id, patch) {
    return q(sb.from(table).update(patch).eq('id', id).select('*').single()).then(function (row) { return replaceRow(tableList(table), row); });
  }
  function ins(table, rows) {
    return q(sb.from(table).insert(rows).select('*')).then(function (out) {
      out = out || [];
      out.forEach(function (row) { tableList(table).push(row); });
      return out;
    });
  }
  function saveSetting(key, value) {
    return q(sb.from('crm_settings').upsert({ key: key, value: value, updated_at: nowIso() }).select('*')).then(function () { S.settings[key] = value; });
  }

  // The lead's "next follow-up" is its earliest open task. Kept on the lead so lists and the website function agree.
  function syncNext(l) {
    var x = openTasks(l.id)[0];
    var want = x ? dayToTs(x.due_date) : null;
    var have = l.next_followup_at ? cairoDay(l.next_followup_at) : '';
    if ((x ? x.due_date : '') === have) return Promise.resolve(l);
    return upd('crm_leads', l.id, { next_followup_at: want });
  }

  // Open follow-up tasks are replaced when a newer one is set, and closed when the lead is closed or lost.
  function closeFollowUps(l) {
    var open = openTasks(l.id).filter(function (x) { return x.kind === 'follow_up'; });
    return Promise.all(open.map(function (x) { return upd('crm_tasks', x.id, { done: true, done_at: nowIso() }); }));
  }

  // Done / Tomorrow / Pick a date: one at a time per task (pressing Done and Tomorrow together used to do both).
  function taskDone(id, btn) {
    var x = S.tasks.filter(function (k) { return k.id === id; })[0];
    if (!x) return;
    once('task:' + id, function () {
      var done = setBusy(btn, '…');
      return upd('crm_tasks', id, { done: true, done_at: nowIso() })
        .then(function () { var l = leadById(x.lead_id); return l && syncNext(l); })
        .then(function () { toast(t('task_done')); route(true); })
        .catch(function (e) { done(); failed(e); });
    });
  }
  var MOVED_MS = 4000;
  var redrawTask = indexed(function (id) {
    var li = app.querySelector('li[data-task="' + id + '"]'), x = S.tasks.filter(function (k) { return k.id === id; })[0];
    if (!li || !x) return;
    var had = li.contains(document.activeElement);
    li.outerHTML = taskHtml(x, !!li.closest('#due'));
    if (had) { var n = app.querySelector('li[data-task="' + id + '"] [data-act=task-done]'); if (n) n.focus({ preventScroll: true }); }
  });
  function movedNote(x) {
    var m = S.moved[x.id];
    if (!m || x.done || m.day !== x.due_date || Date.now() > m.until) return '';
    return m.day === addDays(today(), 1) ? t('moved_tomorrow') : t('moved_to', { date: fmtDay(m.day) });
  }
  function taskMove(id, day, el) {
    var x = S.tasks.filter(function (k) { return k.id === id; })[0];
    if (!x || !/^\d{4}-\d{2}-\d{2}$/.test(day || '')) return;
    once('task:' + id, function () {
      if (el) { keepFocus(el); el.disabled = true; }
      return upd('crm_tasks', id, { due_date: day })
        .then(function () { var l = leadById(x.lead_id); return l && syncNext(l); })
        .then(function () {
          S.moved[id] = { day: day, until: Date.now() + MOVED_MS };
          toast(t('snoozed', { date: relDay(day) }));
          route(true);
          // Then the buttons come back (the task is still open), in place, without redrawing the page.
          setTimeout(function () { delete S.moved[id]; redrawTask(id); }, MOVED_MS + 50);
        })
        .catch(function (e) { if (el) el.disabled = false; failed(e); });
    });
  }

  /* =========================================================================
     Sign in
     ========================================================================= */

  function showLogin(msg) {
    S.user = null;
    S.signedOut = false;
    S.navigated = false;
    if (byId('box').open) byId('box').close();
    if (byId('ask').open) byId('ask').close();
    signoutBtn.hidden = true;
    tabsWrap.hidden = true;
    app.innerHTML =
      '<section class="ad-card ad-login">' +
        '<h1>' + esc(t('sign_in')) + '</h1>' +
        '<p class="ad-hint">' + esc(t('login_hint')) + '</p>' +
        '<form id="login-form" novalidate>' +
          '<label class="ad-field"><span>' + esc(t('email')) + '</span>' +
            '<input type="email" id="login-email" autocomplete="username" inputmode="email" dir="ltr" required></label>' +
          '<label class="ad-field"><span>' + esc(t('password')) + '</span>' +
            '<input type="password" id="login-pass" autocomplete="current-password" dir="ltr" required></label>' +
          '<p class="ad-error" id="login-error" role="alert"' + (msg ? '' : ' hidden') + '>' + esc(msg || '') + '</p>' +
          '<button type="submit" class="btn btn-wa ad-big" id="login-btn">' + esc(t('sign_in')) + '</button>' +
        '</form>' +
      '</section>';
    byId('login-form').addEventListener('submit', function (e) {
      e.preventDefault();
      var email = byId('login-email').value.trim(), pass = byId('login-pass').value;
      var errEl = byId('login-error'), btn = byId('login-btn');
      if (!email || !pass) { errEl.textContent = t('type_both'); errEl.hidden = false; return; }
      var done = setBusy(btn, t('signing_in'));
      errEl.hidden = true;
      withTimeout(sb.auth.signInWithPassword({ email: email, password: pass }))
        .then(function (r) { if (r.error) throw r.error; return startSignedIn(r.data.user); })
        .catch(function (err) { errEl.textContent = friendly(err); errEl.hidden = false; done(); });
    });
  }

  function startSignedIn(user) {
    app.innerHTML = '<p class="ad-loading">' + esc(t('loading')) + '</p>';
    return withTimeout(sb.auth.getUser()).then(function (r) {
      var u = r && r.data && r.data.user;
      if (!u || u.is_anonymous) {
        return withTimeout(sb.auth.signOut()).catch(function () {}).then(function () { showLogin(t('not_allowed_account')); });
      }
      S.user = u;
      signoutBtn.hidden = false;
      tabsWrap.hidden = false;
      // This person's language: remembered on this device at once, and in the CRM settings for other devices.
      var local = null;
      try { local = localStorage.getItem('sl_crm_lang:' + u.id); } catch (e) { local = null; }
      if (local && local !== S.lang) setLang(local, false);
      return loadAll().then(function () {
        var mine = S.settings['lang:' + u.id];
        if (mine && (mine.lang === 'en' || mine.lang === 'ar') && mine.lang !== S.lang) setLang(mine.lang, false);
        route();
      }, showLoadError);
    });
  }

  function showLoadError(e) {
    app.innerHTML = '<section class="ad-card"><h1>' + esc(t('cannot_load')) + '</h1><p class="ad-error">' + esc(friendly(e)) + '</p>' + detailsHtml(e) +
      '<button type="button" class="btn btn-wa ad-big" data-act="reload">' + esc(t('try_again')) + '</button></section>';
  }

  signoutBtn.addEventListener('click', function () {
    var go = function () {
      S.dirty = false;
      S.user = null;
      withTimeout(sb.auth.signOut()).catch(function () {}).then(function () { S.ignoreHash = location.hash !== ''; location.hash = ''; showLogin(); });
    };
    if (!S.dirty) return go();
    ask({ title: t('leave_title'), text: t('leave_text'), yes: t('leave_yes'), no: t('leave_no'), danger: true }).then(function (y) { if (y) go(); });
  });

  /* ---------- Language ---------- */

  function setLang(l, save) {
    S.lang = l === 'ar' ? 'ar' : 'en';
    try {
      localStorage.setItem('sl_crm_lang', S.lang);
      if (S.user) localStorage.setItem('sl_crm_lang:' + S.user.id, S.lang);
    } catch (e) { /* storage blocked */ }
    var html = document.documentElement;
    html.lang = S.lang;
    html.dir = S.lang === 'ar' ? 'rtl' : 'ltr';
    langBtn.textContent = t('lang_btn');
    langBtn.setAttribute('lang', S.lang === 'ar' ? 'en' : 'ar');
    langBtn.setAttribute('aria-label', t('lang_label'));
    signoutBtn.textContent = t('sign_out');
    document.querySelector('.crm-skip').textContent = t('skip');
    if (save && S.user) saveSetting('lang:' + S.user.id, { lang: S.lang }).catch(function () { /* kept on this device anyway */ });
  }

  langBtn.addEventListener('click', function () {
    setLang(S.lang === 'ar' ? 'en' : 'ar', true);
    if (S.user) route(true); else showLogin();
  });

  /* =========================================================================
     Router: #/ today | #/leads | #/new | #/lead/<id> | #/board | #/clients | #/reports | #/settings
     ========================================================================= */

  var TABS = [['', 'nav_today'], ['leads', 'nav_leads'], ['board', 'nav_board'], ['clients', 'nav_clients'], ['reports', 'nav_reports'], ['settings', 'nav_settings']];

  function parseHash() {
    var h = location.hash.replace(/^#\/?/, '');
    var m = h.match(/^lead\/([0-9a-z-]{8,40})$/i);
    if (m) return { view: 'lead', id: m[1], tab: 'leads' };
    var c = h.match(/^client\/([0-9a-z-]{8,40})$/i);
    if (c) return { view: 'client', id: c[1], tab: 'clients' };
    if (h === 'new') return { view: 'new', tab: 'leads' };
    if (['leads', 'board', 'clients', 'reports', 'settings'].indexOf(h) >= 0) return { view: h, tab: h };
    return { view: 'today', tab: '' };
  }

  function renderTabs(tab) {
    tabs.innerHTML = TABS.map(function (x) {
      var on = x[0] === tab;
      return '<a href="#/' + x[0] + '" class="' + (on ? 'on' : '') + '"' + (on ? ' aria-current="page"' : '') + '>' + esc(t(x[1])) + '</a>';
    }).join('');
    tabsWrap.setAttribute('aria-label', 'CRM');
  }

  /* ---------- Redrawing in place keeps what was typed and where the keyboard was ---------- */

  // Forms marked data-dirty (something typed, not saved yet) are copied before a redraw and put back after it.
  function formsSnapshot() {
    var out = {};
    app.querySelectorAll('form[data-dirty][id]').forEach(function (f) {
      out[f.id] = Array.prototype.filter.call(f.elements, function (e) { return e.name && e.type !== 'submit' && e.type !== 'button'; })
        .map(function (e) { return { name: e.name, type: e.type, value: e.value, checked: e.checked }; });
    });
    return out;
  }
  function formsRestore(snap) {
    Object.keys(snap).forEach(function (id) {
      var f = byId(id);
      if (!f) return;
      var used = {};
      snap[id].forEach(function (v) {
        if (v.type === 'radio' || v.type === 'checkbox') {
          var box = f.querySelector('input[name="' + v.name + '"][value="' + (window.CSS && CSS.escape ? CSS.escape(v.value) : v.value) + '"]');
          if (box) box.checked = v.checked;
          return;
        }
        var list = f.querySelectorAll('[name="' + v.name + '"]'), i = used[v.name] = (used[v.name] || 0) + 1, el = list[i - 1];
        if (el) el.value = v.value;
      });
      f.setAttribute('data-dirty', '1');
    });
  }
  // Where the keyboard was: the same button or field after the redraw, else that section's heading, else the page heading.
  function focusKey(el) {
    if (!el || el === app || !app.contains(el)) return null;
    var esc2 = function (v) { return window.CSS && CSS.escape ? CSS.escape(v) : v; };
    var key = null;
    if (el.id) key = '#' + esc2(el.id);
    else if (el.dataset && el.dataset.act) key = '[data-act="' + el.dataset.act + '"]' + (el.dataset.id ? '[data-id="' + esc2(el.dataset.id) + '"]' : '') + (el.dataset.stage ? '[data-stage="' + el.dataset.stage + '"]' : '');
    else if (el.form && el.form.id && el.name) key = '#' + esc2(el.form.id) + ' [name="' + el.name + '"]' + (el.type === 'radio' ? '[value="' + esc2(el.value) + '"]' : '');
    var sec = el.closest('section[aria-labelledby]');
    return { key: key, sec: sec ? sec.getAttribute('aria-labelledby') : null };
  }
  app.addEventListener('focusin', function (e) { S.lastFocus = focusKey(e.target); });
  function focusHeading(h) {
    if (!h) return;
    if (!h.hasAttribute('tabindex')) h.setAttribute('tabindex', '-1');
    h.focus({ preventScroll: true });
  }
  function focusBack(k) {
    var el = k.key && app.querySelector(k.key);
    if (el && !el.disabled && el.getClientRects().length) { el.focus({ preventScroll: true }); return; }
    focusHeading((k.sec && byId(k.sec)) || app.querySelector('h1'));
  }

  // keep: redraw the same page in place (after a change), without scrolling to the top or reloading.
  var draw = indexed(function (r) {
    if (r.view === 'today') showToday();
    else if (r.view === 'leads') showLeads();
    else if (r.view === 'new') showNewLead();
    else if (r.view === 'lead') showLead(r.id);
    else if (r.view === 'client') showClient(r.id);
    else if (r.view === 'board') showBoard();
    else if (r.view === 'clients') showClients();
    else if (r.view === 'reports') showReports();
    else if (r.view === 'settings') showSettings();
  });
  function route(keep) {
    if (!S.user) return;
    var y = window.scrollY;
    var act = document.activeElement;
    var focus = keep ? (act && act !== document.body ? focusKey(act) : S.lastFocus) : null;
    var snap = keep ? formsSnapshot() : {};
    S.hash = location.hash || '#/';
    var r = parseHash();
    if (!keep) S.editLead = null;
    renderTabs(r.tab);
    var stale = Date.now() - S.loadedAt > 60000;
    var p = !keep && stale ? loadAll() : Promise.resolve();
    if (!keep && stale) app.innerHTML = '<p class="ad-loading">' + esc(t('loading')) + '</p>';
    return p.then(function () {
      // A lead page for a Closed lead becomes its client page, and the other way round (after closing or moving back).
      if (r.view === 'lead' || r.view === 'client') {
        var x = leadById(r.id), want = x && (x.stage === 'closed' ? 'client' : 'lead');
        if (want && want !== r.view) {
          history.replaceState(null, '', '#/' + want + '/' + r.id);
          S.hash = location.hash; r = parseHash(); renderTabs(r.tab);
        }
      }
      draw(r);
      formsRestore(snap);
      if (Object.keys(snap).length) S.dirty = true;
      if (keep) { window.scrollTo(0, y); if (focus) focusBack(focus); }
      else { window.scrollTo(0, 0); if (S.navigated) focusHeading(app.querySelector('h1')); }
      S.navigated = true;
    }, showLoadError);
  }

  window.addEventListener('hashchange', function () {
    if (S.ignoreHash) { S.ignoreHash = false; return; }
    if (!S.user) return;
    // Back (the phone's back button) while a box is open closes the box and stays on this page.
    if (dialogOpen()) {
      S.ignoreHash = true;
      location.hash = S.hash;
      if (!boxSaving()) { if (byId('box').open) byId('box').close(); if (byId('ask').open) byId('ask').close(); }
      return;
    }
    if (S.dirty) {
      var target = location.hash;
      S.ignoreHash = true;
      location.hash = S.hash;
      ask({ title: t('leave_title'), text: t('leave_text'), yes: t('leave_yes'), no: t('leave_no'), danger: true }).then(function (y) {
        if (!y) return;
        S.dirty = false;
        location.hash = target;
      });
      return;
    }
    route();
  });
  function freshen() {
    if (!S.user || dialogOpen() || S.dirty || document.hidden) return;
    if (S.day !== today() || Date.now() - S.loadedAt > 5 * 60000) loadAll().then(function () { route(true); }, function () { /* next time */ });
  }
  document.addEventListener('visibilitychange', freshen);
  setInterval(freshen, 60000);
  window.addEventListener('beforeunload', function (e) { if (S.dirty) { e.preventDefault(); e.returnValue = ''; } });

  function go(hash) { if (location.hash === hash) route(); else location.hash = hash; }

  /* =========================================================================
     Shared bits of HTML
     ========================================================================= */

  var MORE = { leads: 100, board: 25, waiting: 20, due: 50, deals: 100 };
  function shown(key) { return S.more[key] || MORE[key.split(':')[0]]; }
  function moreBtn(key, total, tag) {
    var n = shown(key);
    if (total <= n) return '';
    var b = '<button type="button" class="btn btn-ghost crm-more" data-act="more" data-id="' + esc(key) + '">' +
      esc(t('show_more', { n: Math.min(MORE[key.split(':')[0]], total - n), total: total })) + '</button>';
    return tag === 'tr' ? '<tr class="crm-morerow"><td colspan="5">' + b + '</td></tr>' : '<li class="crm-morerow">' + b + '</li>';
  }
  function badge(stage) { return '<span class="crm-badge st-' + esc(stage) + '">' + esc(stageLabel(stage)) + '</span>'; }
  function demoBadge(x) { return x && x.is_demo ? '<span class="crm-badge demo">' + esc(t('sample')) + '</span>' : ''; }
  function options(list, value, labelFn, first) {
    return (first !== undefined ? '<option value="">' + esc(first) + '</option>' : '') + list.map(function (v) {
      return '<option value="' + esc(v) + '"' + (v === value ? ' selected' : '') + '>' + esc(labelFn ? labelFn(v) : v) + '</option>';
    }).join('');
  }
  // Sample leads have made-up numbers: their Call and WhatsApp buttons are off, so nobody calls a stranger by mistake.
  function offBtn(label, l, cls) {
    return '<button type="button" class="btn btn-ghost crm-off ' + (cls || '') + '" disabled data-demo-off title="' + esc(t('demo_no_contact')) + '">' +
      esc(label) + '<span class="sr-only"> ' + esc(l.name) + ' · ' + esc(t('demo_no_contact')) + '</span></button>';
  }
  function callBtn(l, cls) {
    if (l.is_demo) return offBtn(t('call'), l, cls);
    return '<a class="btn btn-ghost ' + (cls || '') + '" href="' + esc(telHref(l.phone)) + '">' + esc(t('call')) + '<span class="sr-only"> ' + esc(l.name) + '</span></a>';
  }
  function waBtn(l, key, cls) {
    if (l.is_demo) return offBtn(t('whatsapp'), l, cls);
    return '<a class="btn btn-wa ' + (cls || '') + '" href="' + esc(waHref(l.phone, message(l, key))) + '" target="_blank" rel="noopener">' +
      esc(t('whatsapp')) + '<span class="sr-only"> ' + esc(l.name) + '</span></a>';
  }
  function lateText(day) {
    var n = daysBetween(day, today());
    return n <= 0 ? relDay(day) : n === 1 ? t('late_1') : t('late_by', { n: n });
  }

  // One task with its one-tap actions (Today and the lead page).
  function taskHtml(x, withName) {
    var l = leadById(x.lead_id) || { id: x.lead_id, name: '?', phone: '' };
    var note = has(x.note) && x.note.indexOf(YEARLY) !== 0 ? x.note : '';
    if (x.done) {
      return '<li class="crm-task is-done" data-task="' + esc(x.id) + '">' +
        '<div class="crm-task-main">' +
          (withName ? '<a class="crm-name" href="' + esc(leadHref(l)) + '">' + esc(l.name) + '</a>' : '') +
          '<span class="crm-kind">' + esc(taskLabel(x)) + '</span><span class="crm-due">' + esc(fmtDay(x.due_date)) + '</span>' +
          (note ? '<p class="crm-sub">' + esc(note) + '</p>' : '') +
        '</div>' +
        '<div class="crm-actions"><span class="crm-donemark">✓ ' + esc(t('done')) + '</span></div></li>';
    }
    var moved = movedNote(x);
    var late = x.due_date < today();
    if (moved) {
      return '<li class="crm-task is-moved" data-task="' + esc(x.id) + '">' +
        '<div class="crm-task-main">' +
          (withName ? '<a class="crm-name" href="' + esc(leadHref(l)) + '">' + esc(l.name) + '</a>' : '') +
          '<span class="crm-kind">' + esc(taskLabel(x)) + '</span>' +
          (note ? '<p class="crm-sub">' + esc(note) + '</p>' : '') +
        '</div>' +
        '<div class="crm-actions"><span class="crm-movedmark" role="status">' + esc(moved) + '</span></div></li>';
    }
    return '<li class="crm-task' + (late ? ' late' : '') + '" data-task="' + esc(x.id) + '">' +
      '<div class="crm-task-main">' +
        (withName ? '<a class="crm-name" href="' + esc(leadHref(l)) + '">' + esc(l.name) + '</a>' : '') +
        '<span class="crm-kind">' + esc(taskLabel(x)) + '</span>' +
        '<span class="crm-due' + (late ? ' late' : '') + '">' + esc(late ? lateText(x.due_date) : t('due_on', { date: relDay(x.due_date) })) + '</span>' +
        ((l.car_interest || note) ? '<p class="crm-sub">' + esc([withName ? l.car_interest : '', note].filter(has).join(' · ')) + '</p>' : '') +
      '</div>' +
      '<div class="crm-actions">' +
        (withName && l.phone ? callBtn(l, 'btn-sm') + waBtn(l, tplFor(x), 'btn-sm') : '') +
        '<button type="button" class="btn btn-silver btn-sm" data-act="task-done" data-id="' + esc(x.id) + '">' + esc(t('done')) + '</button>' +
        '<button type="button" class="btn btn-ghost btn-sm" data-act="task-tomorrow" data-id="' + esc(x.id) + '">' + esc(t('tomorrow')) + '</button>' +
        '<label class="btn btn-ghost btn-sm crm-pick"><span>' + esc(t('pick_date')) + '</span>' +
          '<input type="date" data-act="task-date" data-id="' + esc(x.id) + '" min="' + esc(today()) + '" aria-label="' + esc(t('pick_date')) + '"></label>' +
      '</div></li>';
  }

  /* =========================================================================
     1. TODAY
     ========================================================================= */

  function showToday() {
    var d = today();
    var newToday = S.leads.filter(function (l) { return cairoDay(l.created_at) === d; }).length;
    var open = S.tasks.filter(function (x) { return !x.done && x.due_date <= d && leadById(x.lead_id); })
      .sort(function (a, b) { return a.due_date < b.due_date ? -1 : a.due_date > b.due_date ? 1 : 0; });
    // Below them: tasks just moved (their new date shows for a moment) and tasks done today ("✓ Done", no buttons).
    var movedNow = S.tasks.filter(function (x) { return !x.done && x.due_date > d && movedNote(x) && leadById(x.lead_id); });
    var doneToday = S.tasks.filter(function (x) { return x.done && x.due_date <= d && x.done_at && cairoDay(x.done_at) === d && leadById(x.lead_id); })
      .sort(function (a, b) { return a.done_at < b.done_at ? 1 : -1; });
    var dueList = open.slice(0, shown('due')).concat(movedNow, doneToday);
    var dueToday = open.filter(function (x) { return x.due_date === d; }).length;
    var late = open.length - dueToday;
    var waiting = S.leads.filter(isWaiting).sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; });

    var first = !S.leads.length ? '<section class="ad-card crm-sec crm-first" id="first-run" aria-labelledby="h-first"><h2 class="ad-h3" id="h-first">' + esc(t('first_title')) + '</h2>' +
      '<p class="ad-hint">' + esc(t('first_text')) + '</p><div class="crm-export">' +
      '<a class="btn btn-wa" href="#/new">+ ' + esc(t('first_add')) + '</a><a class="btn btn-ghost" href="#/settings">' + esc(t('first_sample')) + '</a></div></section>' : '';
    app.innerHTML =
      '<h1 class="ad-h1">' + esc(t('nav_today')) + ' <small class="crm-date">' + esc(fmtDay(d)) + '</small></h1>' + first +
      '<div class="crm-stats">' +
        stat('new-today', t('new_today'), newToday) + stat('due-today', t('due_today'), dueToday) + stat('overdue', t('overdue'), late, late > 0) +
      '</div>' +
      '<section class="crm-sec" aria-labelledby="h-wait"><h2 class="ad-h2" id="h-wait">' + esc(t('waiting_title')) + ' <span class="ad-count">' + (waiting.length || '') + '</span></h2>' +
        (waiting.length ? '<p class="ad-hint">' + esc(t('waiting_hint')) + '</p><ul class="crm-list" id="waiting">' + waiting.slice(0, shown('waiting')).map(function (l) {
          return '<li class="crm-task" data-lead="' + esc(l.id) + '"><div class="crm-task-main">' +
            '<a class="crm-name" href="#/lead/' + esc(l.id) + '">' + esc(l.name) + '</a>' + demoBadge(l) +
            '<span class="crm-kind">' + esc(t('src_' + l.source)) + '</span><span class="crm-due">' + esc(fmtWhen(l.created_at)) + '</span>' +
            (l.car_interest ? '<p class="crm-sub">' + esc(l.car_interest) + '</p>' : '') + '</div>' +
            '<div class="crm-actions">' + callBtn(l, 'btn-sm') + waBtn(l, 'new_lead', 'btn-sm') +
              '<a class="btn btn-silver btn-sm" href="#/lead/' + esc(l.id) + '">' + esc(t('open')) + '</a></div></li>';
        }).join('') + moreBtn('waiting', waiting.length) + '</ul>' : '<p class="ad-empty">' + esc(t('no_waiting')) + '</p>') +
      '</section>' +
      '<section class="crm-sec" aria-labelledby="h-due"><h2 class="ad-h2" id="h-due">' + esc(t('due_title')) + ' <span class="ad-count">' + (open.length || '') + '</span></h2>' +
        (!open.length ? '<p class="ad-empty">' + esc(t('nothing_due')) + '</p>' : '') +
        (dueList.length ? '<ul class="crm-list" id="due">' + dueList.map(function (x) { return taskHtml(x, true); }).join('') + moreBtn('due', open.length) + '</ul>' : '') +
      '</section>';
  }

  function stat(k, label, n, warn) {
    return '<div class="crm-stat' + (warn ? ' warn' : '') + '" data-k="' + k + '"><strong>' + n + '</strong><span>' + esc(label) + '</span></div>';
  }

  /* =========================================================================
     2. LEADS (list, search, filters) and Add lead
     ========================================================================= */

  function showLeads() {
    var f = S.f, names = teamNames();
    app.innerHTML =
      '<div class="crm-headrow"><h1 class="ad-h1">' + esc(t('leads_title')) + '</h1>' +
        '<a class="btn btn-wa ad-big crm-add" href="#/new">+ ' + esc(t('add_lead')) + '</a></div>' +
      '<div class="crm-filters">' +
        '<label class="ad-field crm-search"><span class="sr-only">' + esc(t('search')) + '</span>' +
          '<input type="search" id="f-q" placeholder="' + esc(t('search')) + '" value="' + esc(f.q) + '" autocomplete="off"></label>' +
        sel('f-stage', t('f_stage'), options(LEAD_STAGES, f.stage, stageLabel, t('all'))) +
        sel('f-source', t('f_source'), options(SOURCES, f.source, function (s) { return t('src_' + s); }, t('all'))) +
        sel('f-assigned', t('f_assigned'), options(names, f.assigned, null, t('all')) + '<option value="__none"' + (f.assigned === '__none' ? ' selected' : '') + '>' + esc(t('nobody')) + '</option>') +
        sel('f-show', t('f_show'), options(['overdue', 'hot', 'waiting'], f.show, function (s) { return t('show_' + s); }, t('all'))) +
        sel('f-sort', t('sort'), options(['newest', 'oldest', 'next', 'name'], f.sort, function (s) { return t('sort_' + s); })) +
      '</div>' +
      '<p class="crm-count" id="lead-count" aria-live="polite"></p>' +
      '<ul class="crm-leads" id="lead-list"></ul>';
    renderLeadList();
  }
  function sel(id, label, opts) {
    return '<label class="ad-field crm-sel"><span>' + esc(label) + '</span><select id="' + id + '">' + opts + '</select></label>';
  }

  function filteredLeads() {
    var f = S.f, qd = f.q.trim().toLowerCase(), qp = f.q.replace(/\D/g, '');
    var list = S.leads.filter(function (l) {
      if (l.stage === 'closed') return false;
      if (qd && String(l.name).toLowerCase().indexOf(qd) < 0 && !(qp.length >= 3 && String(l.phone).replace(/\D/g, '').indexOf(qp) >= 0)) return false;
      if (f.stage && LEAD_STAGES.indexOf(f.stage) >= 0 && l.stage !== f.stage) return false;
      if (f.source && l.source !== f.source) return false;
      if (f.assigned === '__none' && has(l.assigned_to)) return false;
      if (f.assigned && f.assigned !== '__none' && l.assigned_to !== f.assigned) return false;
      if (f.show === 'overdue' && !isOverdue(l)) return false;
      if (f.show === 'hot' && !isHot(l)) return false;
      if (f.show === 'waiting' && !isWaiting(l)) return false;
      return true;
    });
    var by = {
      newest: function (a, b) { return a.created_at < b.created_at ? 1 : -1; },
      oldest: function (a, b) { return a.created_at < b.created_at ? -1 : 1; },
      next: function (a, b) { var x = nextDay(a) || '9999', y = nextDay(b) || '9999'; return x < y ? -1 : x > y ? 1 : 0; },
      name: function (a, b) { return String(a.name).localeCompare(String(b.name), S.lang); }
    }[f.sort] || null;
    return by ? list.sort(by) : list;
  }

  var renderLeadList = indexed(function () {
    var list = filteredLeads();
    byId('lead-count').textContent = plural(list.length, 'one_lead', 'n_leads');
    byId('lead-list').innerHTML = list.length ? list.slice(0, shown('leads')).map(function (l) {
      var last = lastContact(l), next = nextDay(l), late = isOverdue(l);
      return '<li><a class="crm-lead" href="#/lead/' + esc(l.id) + '">' +
        '<span class="crm-lead-top"><strong class="crm-name">' + esc(l.name) + '</strong>' + badge(l.stage) + demoBadge(l) +
          (late ? '<span class="crm-dot" title="' + esc(t('overdue_dot')) + '"><span class="sr-only">' + esc(t('overdue_dot')) + '</span></span>' : '') + '</span>' +
        '<span class="crm-lead-sub"><span dir="ltr">' + esc(showPhone(l.phone)) + '</span>' + (l.car_interest ? ' · ' + esc(l.car_interest) : '') + ' · ' + esc(t('src_' + l.source)) +
          (has(l.assigned_to) ? ' · ' + esc(l.assigned_to) : '') + '</span>' +
        '<span class="crm-lead-meta"><span>' + esc(t('last_contact')) + ': ' + esc(last ? relDay(cairoDay(last)) : t('never')) + '</span>' +
          '<span class="' + (late ? 'late' : '') + '">' + esc(t('next_fu')) + ': ' + esc(next ? relDay(next) : t('none')) + '</span></span>' +
      '</a></li>';
    }).join('') + moreBtn('leads', list.length) : '<li class="ad-empty">' + esc(t('no_leads')) + '</li>';
  });

  function leadFields(l, isNew) {
    var names = teamNames();
    return '<div class="ad-grid2">' +
        '<label class="ad-field"><span>' + esc(t('f_name')) + '</span><input type="text" name="name" maxlength="80" autocomplete="off" value="' + esc(l.name || '') + '" required></label>' +
        '<label class="ad-field"><span>' + esc(t('f_phone')) + '</span><input type="tel" name="phone" maxlength="25" inputmode="tel" dir="ltr" autocomplete="off" value="' + esc(showPhone(l.phone || '')) + '" required></label>' +
      '</div>' +
      (isNew ? '<div id="dup-warn" class="ad-warn crm-warn" role="status" hidden></div>' : '') +
      '<div class="ad-grid2">' +
        '<label class="ad-field"><span>' + esc(t('f_car')) + ' <em>' + esc(t('optional')) + '</em></span><input type="text" name="car_interest" maxlength="160" list="car-list" value="' + esc(l.car_interest || '') + '"></label>' +
        '<label class="ad-field"><span>' + esc(t('f_budget')) + ' <em>' + esc(t('optional')) + '</em></span><input type="text" name="budget" maxlength="80" value="' + esc(l.budget || '') + '"></label>' +
        '<label class="ad-field"><span>' + esc(t('f_source')) + '</span><select name="source">' + options(SOURCES, l.source || 'walk_in', function (s) { return t('src_' + s); }) + '</select></label>' +
        '<label class="ad-field"><span>' + esc(t('f_assigned')) + ' <em>' + esc(t('optional')) + '</em></span><select name="assigned_to">' + options(names, l.assigned_to || '', null, t('nobody')) + '</select></label>' +
        '<label class="ad-field"><span>' + esc(t('f_lang')) + '</span><select name="language">' + options(['ar', 'en'], l.language || 'ar', function (x) { return t('lang_' + x); }) + '</select></label>' +
        '<label class="ad-field"><span>' + esc(t('f_email')) + ' <em>' + esc(t('optional')) + '</em></span><input type="email" name="email" maxlength="120" dir="ltr" value="' + esc(l.email || '') + '"></label>' +
      '</div>' +
      '<label class="ad-field"><span>' + esc(t('f_notes')) + ' <em>' + esc(t('optional')) + '</em></span><textarea name="notes" rows="3" maxlength="4000">' + esc(l.notes || '') + '</textarea></label>' +
      carList();
  }

  // Reads and checks the lead fields. Returns { error, field } or { row }.
  function readLead(form) {
    var v = function (n) { return form.elements[n].value.trim(); };
    var name = v('name').replace(/\s+/g, ' ');
    if (name.length < 2 || name.length > 80) return { error: t('err_name'), field: 'name' };
    var phone = normPhone(v('phone'));
    if (!phone) return { error: t('err_phone'), field: 'phone' };
    var email = v('email');
    if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return { error: t('err_email'), field: 'email' };
    return { row: {
      name: name, phone: phone, email: email || null, car_interest: v('car_interest') || null, budget: v('budget') || null,
      source: SOURCES.indexOf(v('source')) >= 0 ? v('source') : 'other', assigned_to: v('assigned_to') || null,
      language: v('language') === 'en' ? 'en' : 'ar', notes: form.elements.notes.value.trim()
    } };
  }
  function samePhone(phone, notId) {
    return S.leads.filter(function (l) { return l.phone === phone && l.id !== notId; }).sort(function (a, b) { return a.updated_at < b.updated_at ? 1 : -1; })[0] || null;
  }

  function showNewLead() {
    app.innerHTML =
      '<a class="ad-back" href="#/leads">' + arrow(-1) + ' ' + esc(t('back_leads')) + '</a>' +
      '<form class="ad-card crm-form" id="lead-form" novalidate>' +
        '<h1>' + esc(t('new_lead_title')) + '</h1>' +
        leadFields({}, true) +
        '<div class="ad-error" id="lead-error" role="alert" hidden></div>' +
        '<button type="submit" class="btn btn-wa ad-big ad-huge" id="lead-save">' + esc(t('save')) + '</button>' +
      '</form>';
    var form = byId('lead-form');
    form.elements.phone.addEventListener('input', function () { dupWarn(form); });
    form.addEventListener('input', function () { S.dirty = true; form.setAttribute('data-dirty', '1'); });
    form.addEventListener('submit', function (e) {
      e.preventDefault();
      var r = readLead(form), errEl = byId('lead-error');
      if (r.error) { errEl.textContent = r.error; errEl.hidden = false; form.elements[r.field].focus(); return; }
      errEl.hidden = true;
      var dup = samePhone(r.row.phone);
      var p = dup ? ask({ title: t('dup_ask_title'), text: t('dup_ask_text', { name: dup.name }), yes: t('dup_open'), no: t('dup_add') }) : Promise.resolve(false);
      p.then(function (open) {
        if (open) { S.dirty = false; return go(leadHref(dup)); }
        var done = setBusy(byId('lead-save'));
        r.row.stage = 'new';
        ins('crm_leads', r.row).then(function (rows) {
          S.dirty = false;
          toast(t('lead_added'));
          go('#/lead/' + rows[0].id);
        }).catch(function (err) { done(); failed(err, errEl); });
      });
    });
  }

  function dupWarn(form) {
    var el = byId('dup-warn'), phone = normPhone(form.elements.phone.value), dup = phone && samePhone(phone);
    el.hidden = !dup;
    el.innerHTML = dup ? esc(t('dup_warn', { name: dup.name })) + ' <a href="' + esc(leadHref(dup)) + '">' + esc(t('open_lead', { name: dup.name })) + '</a>' : '';
  }

  /* =========================================================================
     3. LEAD PROFILE: details, stage, calls and notes, tasks, deals
     ========================================================================= */

  function showLead(id) {
    S.dirty = false;
    var l = leadById(id);
    if (!l) {
      app.innerHTML = '<section class="ad-card"><h1>' + esc(t('lead_not_found')) + '</h1><p class="ad-hint">' + esc(t('lead_gone')) + '</p>' +
        '<a class="btn btn-wa ad-big" href="#/leads">' + esc(t('back_leads')) + '</a></section>';
      return;
    }
    var calls = callsOf(id), open = openTasks(id), deals = dealsOf(id);
    var waKey = isWaiting(l) ? 'new_lead' : (open[0] ? tplFor(open[0]) : 'follow_up');
    var day = today();

    app.innerHTML =
      '<a class="ad-back" href="#/leads">' + arrow(-1) + ' ' + esc(t('back_leads')) + '</a>' +
      '<div class="crm-profile-head"><h1 class="ad-h1" id="lead-name">' + esc(l.name) + '</h1>' + badge(l.stage) + demoBadge(l) + '</div>' +
      '<p class="crm-sub"><span dir="ltr">' + esc(showPhone(l.phone)) + '</span> · ' + esc(t('src_' + l.source)) + ' · ' + esc(t('created', { date: relDay(cairoDay(l.created_at)) })) +
        (l.car_interest ? ' · ' + esc(l.car_interest) : '') + (l.stage === 'lost' && l.lost_reason ? ' · ' + esc(t('lost_because', { reason: t('lr_' + l.lost_reason) })) : '') + '</p>' +
      (l.is_demo
        ? '<div class="crm-bigbtns">' + offBtn(t('call'), l, 'ad-big') + offBtn(t('whatsapp'), l, 'ad-big') + '</div>' +
          '<p class="ad-note crm-demo-note" id="demo-note">' + esc(t('demo_no_contact')) + '</p>'
        : '<div class="crm-bigbtns">' +
            '<a class="btn btn-ghost ad-big" id="call-btn" href="' + esc(telHref(l.phone)) + '">' + esc(t('call')) + '</a>' +
            '<button type="button" class="btn btn-wa ad-big" data-act="wa" data-key="' + waKey + '">' + esc(t('whatsapp')) + '</button>' +
          '</div>') +

      detailsCard(l) +

      '<section class="ad-card crm-sec" aria-labelledby="h-stage"><h2 class="ad-h3" id="h-stage">' + esc(t('stage')) + '</h2>' +
        '<div class="crm-stagebtns" role="group" aria-labelledby="h-stage">' + STAGES.map(function (s) {
          return '<button type="button" class="crm-stagebtn st-' + s + (l.stage === s ? ' on' : '') + '" data-act="stage" data-stage="' + s + '" aria-pressed="' + (l.stage === s) + '">' + esc(stageLabel(s)) + '</button>';
        }).join('') + '</div>' +
        '<label class="ad-field crm-assign"><span>' + esc(t('assigned')) + '</span><select id="assign">' + options(teamNames(), l.assigned_to || '', null, t('nobody')) + '</select></label>' +
      '</section>' +

      '<section class="ad-card crm-sec" aria-labelledby="h-log"><h2 class="ad-h3" id="h-log">' + esc(t('log_title')) + '</h2>' +
        '<form id="log-form" novalidate>' +
          '<fieldset class="ad-field"><legend>' + esc(t('kind')) + '</legend><div class="crm-chips">' + KINDS.map(function (k, i) {
            return '<label class="crm-chip"><input type="radio" name="kind" value="' + k + '"' + (i === 0 ? ' checked' : '') + '><span>' + esc(t('kd_' + k)) + '</span></label>';
          }).join('') + '</div></fieldset>' +
          '<fieldset class="ad-field"><legend>' + esc(t('outcome')) + '</legend><div class="crm-chips">' + OUTCOMES.map(function (k) {
            return '<label class="crm-chip"><input type="radio" name="outcome" value="' + k + '"><span>' + esc(t('oc_' + k)) + '</span></label>';
          }).join('') + '</div></fieldset>' +
          '<label class="ad-field"><span>' + esc(t('f_log_notes')) + ' <em>' + esc(t('optional')) + '</em></span><textarea name="notes" rows="2" maxlength="2000"></textarea></label>' +
          '<div class="ad-grid2">' +
            '<label class="ad-field"><span>' + esc(t('next_action')) + ' <em>' + esc(t('optional')) + '</em></span><input type="text" name="next_action" maxlength="200"></label>' +
            '<label class="ad-field"><span>' + esc(t('next_date')) + '</span><input type="date" name="next_date" min="' + day + '" value="' + addDays(day, 2) + '"></label>' +
          '</div>' +
          '<div class="crm-quick" role="group" aria-label="' + esc(t('next_date')) + '">' +
            [['tomorrow', 1], ['in3', 3], ['next_week', 7]].map(function (x) {
              return '<button type="button" class="btn btn-ghost btn-sm" data-act="quick-date" data-days="' + x[1] + '">' + esc(t(x[0])) + '</button>';
            }).join('') +
            '<button type="button" class="btn btn-ghost btn-sm" data-act="quick-date" data-days="">' + esc(t('no_date')) + '</button>' +
          '</div>' +
          '<div class="ad-error" id="log-error" role="alert" hidden></div>' +
          '<button type="submit" class="btn btn-wa ad-big" id="log-save">' + esc(t('add_log')) + '</button>' +
        '</form>' +
      '</section>' +

      tasksSection(l, t('tasks')) +

      (deals.length ? '<section class="ad-card crm-sec" aria-labelledby="h-deals"><h2 class="ad-h3" id="h-deals">' + esc(t('deals_of')) + '</h2><ul class="crm-deals">' +
        deals.map(function (d) {
          return '<li><strong>' + esc(d.car_name) + '</strong> · ' + esc(money(d.amount)) + ' · ' + esc(fmtDay(d.deal_date)) + (has(d.salesperson) ? ' · ' + esc(d.salesperson) : '') + '</li>';
        }).join('') + '</ul></section>' : '') +

      timelineSection(calls) +

      '<p class="crm-danger"><button type="button" class="btn ad-btn-danger-line" data-act="del-lead">' + esc(t('delete_lead')) + '</button></p>';

    wireLead(l);
  }

  // After a redraw: put the keyboard on this control.
  function afterDraw(p, sel) { if (p) p.then(function () { var el = app.querySelector(sel); if (el) el.focus({ preventScroll: true }); }); }

  // Details: open, read-only text first; "Edit lead" turns it into fields with Save and Cancel.
  function detailsCard(l) {
    var head = '<section class="ad-card crm-sec crm-details" id="details" aria-labelledby="h-details"><h2 class="ad-h3" id="h-details">' + esc(t('details')) + '</h2>';
    if (S.editLead !== l.id) {
      var row = function (label, value, ltr) {
        return '<div class="crm-dl-row"><dt>' + esc(label) + '</dt><dd' + (ltr && has(value) ? ' dir="ltr"' : '') + '>' +
          (has(value) ? esc(value) : '<span class="crm-unset">' + esc(t('not_set')) + '</span>') + '</dd></div>';
      };
      return head + '<dl class="crm-dl" id="details-view">' +
          row(t('f_name'), l.name) + row(t('f_phone'), showPhone(l.phone), true) + row(t('f_car'), l.car_interest) + row(t('f_budget'), l.budget) +
          row(t('f_notes'), l.notes) + row(t('f_source'), t('src_' + l.source)) + row(t('f_lang'), t('lang_' + (l.language === 'en' ? 'en' : 'ar'))) +
          row(t('assigned'), l.assigned_to) + row(t('date_added'), fmtDay(cairoDay(l.created_at))) + (has(l.email) ? row(t('f_email'), l.email, true) : '') +
        '</dl>' +
        '<button type="button" class="btn btn-silver ad-big" data-act="edit-lead">' + esc(t('edit_lead')) + '</button></section>';
    }
    return head + '<form id="details-form" novalidate>' + leadFields(l, false) +
        '<div class="ad-error" id="details-error" role="alert" hidden></div>' +
        '<div class="crm-export"><button type="submit" class="btn btn-wa ad-big" id="details-save">' + esc(t('save')) + '</button>' +
        '<button type="button" class="btn btn-ghost ad-big" data-act="edit-cancel">' + esc(t('cancel')) + '</button></div>' +
      '</form></section>';
  }

  // Tasks of a lead or client (lead page and client page).
  function tasksSection(l, title) {
    var open = openTasks(l.id);
    return '<section class="ad-card crm-sec" aria-labelledby="h-tasks"><h2 class="ad-h3" id="h-tasks">' + esc(title) + '</h2>' +
      (function () {
        var done = tasksOf(l.id).filter(function (x) { return x.done; }).sort(function (a, b) { return (a.done_at || a.due_date) < (b.done_at || b.due_date) ? 1 : -1; });
        var all = open.concat(done);
        return (open.length ? '' : '<p class="ad-empty">' + esc(t('no_tasks')) + '</p>') +
          (all.length ? '<ul class="crm-list" id="lead-tasks">' + all.map(function (x) { return taskHtml(x, false); }).join('') + '</ul>' : '');
      })() +
    '</section>';
  }

  // Calls, visits and notes, newest first (lead page and client page).
  function timelineSection(calls) {
    return '<section class="ad-card crm-sec" aria-labelledby="h-time"><h2 class="ad-h3" id="h-time">' + esc(t('timeline')) + '</h2>' +
      (calls.length ? '<ol class="crm-timeline" id="timeline">' + calls.map(function (c) {
        var who = c.created_by === 'website' ? t('by_website') : (has(c.created_by) ? c.created_by.split('@')[0] : '');
        return '<li class="kd-' + esc(c.kind) + '"><p class="crm-tl-head"><strong>' + esc(t('kd_' + c.kind)) + '</strong>' +
          (c.outcome ? ' · ' + esc(outcomeLabel(c.outcome)) : '') +
          ' <span class="crm-tl-when">' + esc(fmtWhen(c.created_at)) + (who ? ' · ' + esc(who) : '') + '</span></p>' +
          (has(c.notes) ? '<p class="crm-tl-notes">' + esc(c.notes) + '</p>' : '') +
          (has(c.next_action) || c.next_date ? '<p class="crm-tl-next">' + arrow(1) + ' ' + esc([c.next_action, c.next_date ? relDay(c.next_date) : ''].filter(has).join(' · ')) + '</p>' : '') +
        '</li>';
      }).join('') + '</ol>' : '<p class="ad-empty">' + esc(t('no_timeline')) + '</p>') +
    '</section>';
  }

  /* ---------- Client page: the sale, after-sale tasks, the whole history; move back to lead; delete ---------- */

  function showClient(id) {
    S.dirty = false;
    var l = leadById(id);
    if (!l) {
      app.innerHTML = '<section class="ad-card"><h1>' + esc(t('lead_not_found')) + '</h1><p class="ad-hint">' + esc(t('lead_gone')) + '</p>' +
        '<a class="btn btn-wa ad-big" href="#/clients">' + esc(t('back_clients')) + '</a></section>';
      return;
    }
    var d = dealsOf(id)[0];
    var row = function (label, value, ltr) {
      return '<div class="crm-dl-row"><dt>' + esc(label) + '</dt><dd' + (ltr && has(value) ? ' dir="ltr"' : '') + '>' +
        (has(value) ? esc(value) : '<span class="crm-unset">' + esc(t('not_set')) + '</span>') + '</dd></div>';
    };
    app.innerHTML =
      '<a class="ad-back" href="#/clients">' + arrow(-1) + ' ' + esc(t('back_clients')) + '</a>' +
      '<div class="crm-profile-head"><h1 class="ad-h1" id="client-name">' + esc(l.name) + '</h1>' + badge(l.stage) + demoBadge(l) + '</div>' +
      (l.is_demo
        ? '<div class="crm-bigbtns">' + offBtn(t('call'), l, 'ad-big') + offBtn(t('whatsapp'), l, 'ad-big') + '</div>' +
          '<p class="ad-note crm-demo-note" id="demo-note">' + esc(t('demo_no_contact')) + '</p>'
        : '<div class="crm-bigbtns">' +
            '<a class="btn btn-ghost ad-big" id="call-btn" href="' + esc(telHref(l.phone)) + '">' + esc(t('call')) + '</a>' +
            '<button type="button" class="btn btn-wa ad-big" data-act="wa" data-key="after_sale">' + esc(t('whatsapp')) + '</button>' +
          '</div>') +
      '<section class="ad-card crm-sec" id="client-sale" aria-labelledby="h-sale"><h2 class="ad-h3" id="h-sale">' + esc(t('client_sale')) + '</h2>' +
        '<dl class="crm-dl">' +
          row(t('f_name'), l.name) + row(t('f_phone'), showPhone(l.phone), true) +
          (d ? row(t('car_name'), d.car_name) + row(t('col_amount'), money(d.amount)) + row(t('deal_date'), fmtDay(d.deal_date)) + row(t('salesperson'), d.salesperson) : '') +
        '</dl>' + (d ? '' : '<p class="ad-empty">' + esc(t('no_sale')) + '</p>') +
      '</section>' +
      tasksSection(l, t('after_tasks')) +
      timelineSection(callsOf(id)) +
      '<p class="crm-danger crm-export">' +
        '<button type="button" class="btn btn-ghost" data-act="move-back">' + esc(t('back_to_lead')) + '</button>' +
        '<button type="button" class="btn ad-btn-danger-line" data-act="del-client">' + esc(t('del_client')) + '</button>' +
      '</p>';
  }

  var AFTER_SALE = function (x) { return x.kind === 'after_sale_check' || x.kind === 'service_reminder' || (x.kind === 'custom' && String(x.note || '').indexOf(YEARLY) === 0); };

  // Back to Leads: his deal and his after-sale tasks are deleted, the stage goes back to Contacted.
  function moveBack(l, btn) {
    ask({ title: t('back_title', { name: l.name }), text: t('back_text'), yes: t('back_yes'), danger: true }).then(function (y) {
      if (!y) return;
      once('lead:' + l.id, function () {
        var done = setBusy(btn, '…');
        var taskIds = tasksOf(l.id).filter(AFTER_SALE).map(function (x) { return x.id; });
        return q(sb.from('crm_deals').delete().eq('lead_id', l.id))
          .then(function () { return taskIds.length ? q(sb.from('crm_tasks').delete().in('id', taskIds)) : null; })
          .then(function () {
            S.deals = S.deals.filter(function (x) { return x.lead_id !== l.id; });
            S.tasks = S.tasks.filter(function (x) { return taskIds.indexOf(x.id) < 0; });
            return upd('crm_leads', l.id, { stage: 'contacted', stage_changed_at: nowIso(), closed_at: null, lost_reason: null });
          })
          .then(function (fresh) { return syncNext(fresh); })
          .then(function () { toast(t('moved_back')); go('#/lead/' + l.id); })
          .catch(function (e) { done(); failed(e); });
      });
    });
  }

  function wireLead(l) {
    var log = byId('log-form');
    log.addEventListener('submit', function (e) { e.preventDefault(); saveLog(l, log); });
    // Only typed words count as unsaved (tapping an outcome chip alone does not make leaving ask).
    log.addEventListener('input', function () {
      log.setAttribute('data-dirty', '1');
      if (has(log.elements.notes.value) || has(log.elements.next_action.value)) S.dirty = true;
    });
    byId('assign').addEventListener('change', function () {
      var v = this.value || null, el = this;
      el.disabled = true;
      upd('crm_leads', l.id, { assigned_to: v }).then(function () { toast(t('saved')); route(true); }).catch(function (err) { el.disabled = false; failed(err); });
    });
    var df = byId('details-form');
    if (!df) return;
    df.addEventListener('input', function () { S.dirty = true; df.setAttribute('data-dirty', '1'); });
    df.addEventListener('submit', function (e) {
      e.preventDefault();
      var r = readLead(df), errEl = byId('details-error');
      if (r.error) { errEl.textContent = r.error; errEl.hidden = false; df.elements[r.field].focus(); return; }
      errEl.hidden = true;
      // A changed number that another lead already has: ask before saving a second lead with it.
      var other = r.row.phone !== l.phone ? samePhone(r.row.phone, l.id) : null;
      var p = other ? ask({ title: t('dup_edit_title'), text: t('dup_edit_text', { name: other.name }), yes: t('dup_edit_yes') }) : Promise.resolve(true);
      p.then(function (go2) {
        if (!go2) return;
        var done = setBusy(byId('details-save'));
        upd('crm_leads', l.id, r.row).then(function () {
          S.dirty = false; S.editLead = null; df.removeAttribute('data-dirty'); toast(t('saved')); afterDraw(route(true), '[data-act=edit-lead]');
        })
          .catch(function (err) { done(); failed(err, errEl); });
      });
    });
  }

  // A call, visit or note. Choosing a next date sets the next follow-up task (older open follow-ups are replaced).
  function saveLog(l, form) {
    var kind = (form.querySelector('input[name=kind]:checked') || {}).value || 'call';
    var outcome = (form.querySelector('input[name=outcome]:checked') || {}).value || null;
    var notes = form.elements.notes.value.trim(), nextAction = form.elements.next_action.value.trim(), nextDate = form.elements.next_date.value;
    var errEl = byId('log-error');
    if (!outcome && !notes) { errEl.textContent = t('err_log'); errEl.hidden = false; return; }
    if (nextDate && !/^\d{4}-\d{2}-\d{2}$/.test(nextDate)) nextDate = '';
    errEl.hidden = true;
    var done = setBusy(byId('log-save'));
    var patch = {};
    var talked = kind === 'visit' || (kind !== 'note' && outcome !== 'no_answer');
    if (kind === 'visit' || outcome === 'booked_visit') { if (l.stage === 'new' || l.stage === 'contacted') patch.stage = 'visit'; }
    else if (talked && l.stage === 'new') patch.stage = 'contacted';
    if (patch.stage) patch.stage_changed_at = nowIso();
    ins('crm_calls', { lead_id: l.id, created_by: (S.user && S.user.email) || null, kind: kind, outcome: outcome, notes: notes,
      next_action: nextAction || null, next_date: nextDate || null })
      .then(function () {
        if (!nextDate) return;
        return closeFollowUps(l).then(function () {
          return ins('crm_tasks', { lead_id: l.id, kind: 'follow_up', due_date: nextDate, note: nextAction || '', is_demo: !!l.is_demo });
        });
      })
      .then(function () { return Object.keys(patch).length ? upd('crm_leads', l.id, patch) : l; })
      .then(function (fresh) { return syncNext(fresh); })
      .then(function () {
        S.dirty = false;
        form.removeAttribute('data-dirty');
        toast(nextDate ? t('log_saved', { date: relDay(nextDate) }) : t('log_saved_plain'));
        route(true);
      })
      .catch(function (e) { done(); failed(e, errEl); });
  }

  /* ---------- Stage moves (lead page and board): Closed and Lost ask first ---------- */

  var busy = {};
  function once(key, fn) {
    if (busy[key]) return Promise.resolve(false);
    busy[key] = true;
    return Promise.resolve().then(fn).then(function (v) { delete busy[key]; return v; }, function (e) { delete busy[key]; throw e; });
  }
  function stageBtns(on) { app.querySelectorAll('[data-act=stage]').forEach(function (b) { if (!on) keepFocus(b); b.disabled = !on; }); }
  function moveStage(l, stage) {
    if (!l || l.stage === stage) return Promise.resolve(false);
    return once('lead:' + l.id, function () {
      if (stage === 'closed') return closeDeal(l);
      if (stage === 'lost') return markLost(l);
      stageBtns(false);
      return upd('crm_leads', l.id, { stage: stage, stage_changed_at: nowIso(), lost_reason: null, closed_at: null })
        .then(function () { toast(t('moved', { stage: stageLabel(stage) })); route(true); return true; })
        .catch(function (e) { stageBtns(true); failed(e); return false; });
    });
  }

  function closeDeal(l) {
    var names = teamNames(), day = today();
    return formBox({
      title: t('deal_title'), yes: t('close_btn'),
      body:
        '<label class="ad-field"><span>' + esc(t('salesperson')) + '</span>' +
          '<input type="text" name="salesperson" maxlength="60" list="box-team-list" value="' + esc(l.assigned_to || '') + '">' +
          '<datalist id="box-team-list">' + names.map(function (n) { return '<option value="' + esc(n) + '">'; }).join('') + '</datalist></label>' +
        '<label class="ad-field"><span>' + esc(t('car_name')) + '</span><input type="text" name="car_name" maxlength="160" list="box-car-list" value="' + esc(l.car_interest || '') + '" required></label>' +
        '<div class="ad-grid2">' +
          '<label class="ad-field"><span>' + esc(t('amount')) + '</span><input type="text" name="amount" inputmode="numeric" dir="ltr" autocomplete="off" required></label>' +
          '<label class="ad-field"><span>' + esc(t('deal_date')) + '</span><input type="date" name="deal_date" max="' + day + '" value="' + day + '" required></label>' +
        '</div>' + carList('box-car-list'),
      check: function (f) {
        var car = f.elements.car_name.value.trim().replace(/\s+/g, ' ');
        var amount = Number(f.elements.amount.value.replace(/[٠-٩]/g, function (c) { return String(c.charCodeAt(0) - 0x660); }).replace(/[,\s]/g, ''));
        var date = f.elements.deal_date.value;
        if (!car) return { error: t('err_car') };
        if (!f.elements.amount.value.trim() || !isFinite(amount) || amount < 0 || amount > 1e12) return { error: t('err_amount') };
        if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return { error: t('err_date') };
        return { values: { salesperson: f.elements.salesperson.value.trim().slice(0, 60) || null, car_name: car, amount: amount, deal_date: date } };
      },
      run: function (v) { return saveDeal(l, v); }
    }).then(function (v) {
      if (!v) return false;
      toast(t('deal_saved'));
      route(true);
      return true;
    });
  }

  // The deal row, the lead moved to Closed, open follow-ups closed, and the after-sale reminders (retention).
  // One lead = one deal: a lead that already has a deal gets that deal updated, never a second one; its after-sale
  // reminders are moved to the new dates instead of being added again.
  function saveDeal(l, v) {
    var demo = !!l.is_demo;
    var old = dealsOf(l.id)[0];
    var fields = { deal_date: v.deal_date, salesperson: v.salesperson, car_name: v.car_name, amount: v.amount };
    var saved = old ? upd('crm_deals', old.id, fields) : ins('crm_deals', Object.assign({ lead_id: l.id, notes: '', is_demo: demo }, fields));
    return saved
      .then(function () { return closeFollowUps(l); })
      .then(function () {
        var want = [
          { lead_id: l.id, kind: 'after_sale_check', due_date: addDays(v.deal_date, 3), note: 'Thank you / how is the car?', is_demo: demo },
          { lead_id: l.id, kind: 'service_reminder', due_date: addDays(v.deal_date, 90), note: '', is_demo: demo },
          { lead_id: l.id, kind: 'custom', due_date: addDays(v.deal_date, 365), note: YEARLY, is_demo: demo }
        ];
        var mine = tasksOf(l.id).filter(AFTER_SALE), add = [], moves = [];
        want.forEach(function (w) {
          var same = mine.filter(function (x) { return x.kind === w.kind; });
          var open = same.filter(function (x) { return !x.done; })[0];
          if (open) { if (open.due_date !== w.due_date) moves.push(upd('crm_tasks', open.id, { due_date: w.due_date })); }
          else if (!same.length) add.push(w);
        });
        return Promise.all(moves).then(function () { return add.length ? ins('crm_tasks', add) : null; });
      })
      .then(function () {
        var closedAt = v.deal_date === today() ? nowIso() : dayToTs(v.deal_date);
        return upd('crm_leads', l.id, { stage: 'closed', stage_changed_at: nowIso(), closed_at: closedAt, lost_reason: null,
          car_interest: l.car_interest || v.car_name, assigned_to: l.assigned_to || v.salesperson });
      })
      .then(function (fresh) { return syncNext(fresh); });
  }

  function markLost(l) {
    return formBox({
      title: t('lost_title'), yes: t('lost_btn'), danger: true,
      body: '<fieldset class="ad-field"><legend class="sr-only">' + esc(t('lost_title')) + '</legend><div class="crm-chips crm-chips-col">' + LOST.map(function (r) {
        return '<label class="crm-chip"><input type="radio" name="reason" value="' + r + '"><span>' + esc(t('lr_' + r)) + '</span></label>';
      }).join('') + '</div></fieldset>',
      check: function (f) {
        var r = (f.querySelector('input[name=reason]:checked') || {}).value;
        return r ? { values: { reason: r } } : { error: t('err_reason') };
      },
      run: function (v) {
        return upd('crm_leads', l.id, { stage: 'lost', lost_reason: v.reason, stage_changed_at: nowIso(), closed_at: null })
          .then(function () { return closeFollowUps(l); })
          .then(function () { return syncNext(leadById(l.id)); });
      }
    }).then(function (v) {
      if (!v) return false;
      toast(t('lost_saved'));
      route(true);
      return true;
    });
  }

  function deleteLead(l, btn, client) {
    var title = client ? t('del_client_title', { name: l.name }) : t('del_title', { name: l.name });
    ask({ title: title, text: client ? t('del_client_text') : t('del_text'), yes: t('del_yes'), danger: true }).then(function (y) {
      if (!y) return;
      var done = setBusy(btn, '…');
      // The database deletes calls, tasks and deals with the lead (on delete cascade); they are removed here first anyway.
      Promise.all(['crm_calls', 'crm_tasks', 'crm_deals'].map(function (tb) { return q(sb.from(tb).delete().eq('lead_id', l.id)); }))
        .then(function () { return q(sb.from('crm_leads').delete().eq('id', l.id)); })
        .then(function () {
          S.leads = S.leads.filter(function (x) { return x.id !== l.id; });
          ['calls', 'tasks', 'deals'].forEach(function (k) { S[k] = S[k].filter(function (x) { return x.lead_id !== l.id; }); });
          toast(t('deleted'));
          go(client ? '#/clients' : '#/leads');
        })
        .catch(function (e) { done(); failed(e); });
    });
  }

  function waBox(l, key) {
    if (!l || l.is_demo) return;
    formBox({
      title: t('wa_title'), text: t('wa_hint'), yes: t('open_wa'),
      body: '<label class="ad-field"><span>' + esc(t('msg')) + '</span><textarea name="msg" rows="5" maxlength="1500" dir="auto">' + esc(message(l, key)) + '</textarea></label>',
      check: function (f) { return { values: { msg: f.elements.msg.value.trim() } }; }
    }).then(function (v) {
      if (!v) return;
      var w = window.open(waHref(l.phone, v.msg), '_blank');
      if (w) { try { w.opener = null; } catch (e) { /* other origin */ } } else location.href = waHref(l.phone, v.msg);
    });
  }

  /* =========================================================================
     4. BOARD (drag and drop on a computer, "Move to…" on a phone)
     ========================================================================= */

  function showBoard() {
    var cols = ['new', 'contacted', 'visit', 'closed'];
    var lost = S.leads.filter(function (l) { return l.stage === 'lost'; });
    app.innerHTML =
      '<h1 class="ad-h1">' + esc(t('board_title')) + '</h1>' +
      '<p class="ad-hint">' + esc(t(TOUCH() ? 'drag_hint_touch' : 'drag_hint')) + '</p>' +
      '<div class="crm-board">' + cols.map(function (s) {
        var list = boardList(s);
        return '<section class="crm-col st-' + s + '" aria-labelledby="col-' + s + '"><h2 id="col-' + s + '">' + esc(stageLabel(s)) + ' <span class="ad-count">' + (list.length || '0') + '</span></h2>' +
          '<ul class="crm-cards" data-drop="' + s + '">' + (list.length ? list.slice(0, shown('board:' + s)).map(cardHtml).join('') + moreBtn('board:' + s, list.length) : '<li class="crm-empty">' + esc(t('empty_col')) + '</li>') + '</ul></section>';
      }).join('') + '</div>' +
      '<details class="crm-lostcol"><summary>' + esc(t('lost_n', { n: lost.length })) + '</summary>' +
        '<ul class="crm-cards" data-drop="lost">' + (lost.length ? boardList('lost').slice(0, shown('board:lost')).map(cardHtml).join('') + moreBtn('board:lost', lost.length) : '<li class="crm-empty">' + esc(t('empty_col')) + '</li>') + '</ul></details>';
  }
  function boardList(stage) {
    return S.leads.filter(function (l) { return l.stage === stage; }).sort(function (a, b) {
      return (a.stage_changed_at || a.created_at) < (b.stage_changed_at || b.created_at) ? 1 : -1;
    });
  }
  function cardHtml(l) {
    var days = Math.max(0, daysBetween(cairoDay(l.stage_changed_at || l.created_at), today()));
    var late = isOverdue(l);
    var closed = l.stage === 'closed';
    return '<li class="crm-card' + (closed ? ' is-client' : '') + '"' + (TOUCH() || closed ? '' : ' draggable="true"') + ' data-lead="' + esc(l.id) + '" data-href="' + esc(leadHref(l)) + '">' +
      '<p class="crm-card-top"><a href="' + esc(leadHref(l)) + '" class="crm-name">' + esc(l.name) + '</a>' +
        (late ? '<span class="crm-dot" title="' + esc(t('overdue_dot')) + '"><span class="sr-only">' + esc(t('overdue_dot')) + '</span></span>' : '') + demoBadge(l) + '</p>' +
      (l.car_interest ? '<p class="crm-sub">' + esc(l.car_interest) + '</p>' : '') +
      '<p class="crm-card-meta">' + esc(t('days_in', { n: days })) + '</p>' +
      (closed ? '<a class="btn btn-ghost btn-sm crm-opencl" href="' + esc(leadHref(l)) + '">' + esc(t('open_client')) + '<span class="sr-only"> ' + esc(l.name) + '</span></a>' :
      '<label class="crm-move"><span class="sr-only">' + esc(t('move_label', { name: l.name })) + '</span>' +
        '<select data-act="move" data-id="' + esc(l.id) + '"><option value="">' + esc(t('move_to')) + '</option>' +
          STAGES.filter(function (s) { return s !== l.stage; }).map(function (s) { return '<option value="' + s + '">' + esc(stageLabel(s)) + '</option>'; }).join('') +
        '</select></label>') +
    '</li>';
  }

  app.addEventListener('dragstart', function (e) {
    var card = e.target.closest && e.target.closest('.crm-card');
    if (!card) return;
    e.dataTransfer.setData('text/plain', card.dataset.lead);
    e.dataTransfer.effectAllowed = 'move';
    card.classList.add('dragging');
  });
  app.addEventListener('dragend', function (e) {
    var card = e.target.closest && e.target.closest('.crm-card');
    if (card) card.classList.remove('dragging');
    app.querySelectorAll('.drop-on').forEach(function (x) { x.classList.remove('drop-on'); });
  });
  app.addEventListener('dragover', function (e) {
    var col = e.target.closest && e.target.closest('[data-drop]');
    if (!col) return;
    e.preventDefault();
    e.dataTransfer.dropEffect = 'move';
    app.querySelectorAll('.drop-on').forEach(function (x) { if (x !== col) x.classList.remove('drop-on'); });
    col.classList.add('drop-on');
  });
  app.addEventListener('drop', function (e) {
    var col = e.target.closest && e.target.closest('[data-drop]');
    if (!col) return;
    e.preventDefault();
    col.classList.remove('drop-on');
    var l = leadById(e.dataTransfer.getData('text/plain'));
    if (l) moveStage(l, col.dataset.drop);
  });

  /* =========================================================================
     5. CLIENTS AND SALES (+ CSV export)
     ========================================================================= */

  function dealRows() {
    var qd = S.cq.trim().toLowerCase(), qp = S.cq.replace(/\D/g, '');
    return S.leads.filter(function (l) { return l.stage === 'closed'; }).map(function (l) {
      return { l: l, d: dealsOf(l.id)[0] || { lead_id: l.id, deal_date: l.closed_at ? cairoDay(l.closed_at) : '', car_name: '', amount: null, salesperson: '' } };
    }).filter(function (x) {
      if (!qd) return true;
      return [x.l.name, x.d.car_name, x.d.salesperson].join(' ').toLowerCase().indexOf(qd) >= 0 || (qp.length >= 3 && String(x.l.phone).indexOf(qp) >= 0);
    }).sort(function (a, b) { return a.d.deal_date < b.d.deal_date ? 1 : -1; });
  }

  function showClients() {
    app.innerHTML =
      '<h1 class="ad-h1">' + esc(t('clients_title')) + '</h1>' +
      '<div class="crm-stats crm-stats-2" id="deal-totals"></div>' +
      '<div class="crm-filters crm-filters-1">' +
        '<label class="ad-field crm-search"><span class="sr-only">' + esc(t('search_clients')) + '</span>' +
          '<input type="search" id="c-q" placeholder="' + esc(t('search_clients')) + '" value="' + esc(S.cq) + '" autocomplete="off"></label>' +
      '</div>' +
      '<div class="crm-export">' +
        '<button type="button" class="btn btn-silver" data-act="csv-deals">' + esc(t('export_deals')) + '</button>' +
        '<button type="button" class="btn btn-ghost" data-act="csv-leads">' + esc(t('export_leads')) + '</button>' +
      '</div>' +
      '<div class="crm-table-wrap"><table class="crm-table" id="deals"><caption class="sr-only">' + esc(t('clients_title')) + '</caption><thead><tr>' +
        ['col_date', 'col_client', 'col_car', 'col_amount', 'col_sales'].map(function (k) { return '<th scope="col">' + esc(t(k)) + '</th>'; }).join('') +
      '</tr></thead><tbody id="deal-rows"></tbody></table></div>';
    renderDeals();
  }
  var renderDeals = indexed(function () {
    var rows = dealRows();
    var sum = rows.reduce(function (s, x) { return s + (Number(x.d.amount) || 0); }, 0);
    byId('deal-totals').innerHTML = stat('deals', t('deals_n'), rows.length) + '<div class="crm-stat" data-k="revenue"><strong>' + esc(money(sum)) + '</strong><span>' + esc(t('revenue')) + '</span></div>';
    byId('deal-rows').innerHTML = rows.length ? rows.slice(0, shown('deals')).map(function (x) {
      return '<tr class="crm-row-link" data-href="#/client/' + esc(x.l.id) + '"><td data-th="' + esc(t('col_date')) + '">' + esc(fmtDay(x.d.deal_date)) + '</td>' +
        '<td data-th="' + esc(t('col_client')) + '"><a href="#/client/' + esc(x.l.id) + '">' + esc(x.l.name) + '</a>' + demoBadge(x.d) + '<br><small dir="ltr">' + esc(showPhone(x.l.phone)) + '</small></td>' +
        '<td data-th="' + esc(t('col_car')) + '">' + esc(x.d.car_name) + '</td>' +
        '<td data-th="' + esc(t('col_amount')) + '" class="num">' + esc(money(x.d.amount)) + '</td>' +
        '<td data-th="' + esc(t('col_sales')) + '">' + esc(x.d.salesperson || '') + '</td></tr>';
    }).join('') + moreBtn('deals', rows.length, 'tr') : '<tr><td colspan="5" class="ad-empty">' + esc(t('no_deals')) + '</td></tr>';
  });

  // CSV that Excel opens right with Arabic: UTF-8 with BOM, quoted cells, CRLF. Cells that start like a formula are made plain text.
  function csvCell(v) {
    var s = v === null || v === undefined ? '' : String(v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  function csv(rows) { return '﻿' + rows.map(function (r) { return r.map(csvCell).join(','); }).join('\r\n') + '\r\n'; }
  function download(name, text) {
    var url = URL.createObjectURL(new Blob([text], { type: 'text/csv;charset=utf-8' }));
    var a = document.createElement('a');
    a.href = url; a.download = name; a.hidden = true;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(function () { URL.revokeObjectURL(url); }, 10000);
    toast(t('exported', { name: name }));
  }
  var exportDeals = indexed(function () {
    var rows = [['col_date', 'col_client', 'col_phone', 'col_car', 'col_amount', 'col_sales', 'col_sample'].map(t)];
    dealRows().forEach(function (x) {
      rows.push([x.d.deal_date, x.l.name, showPhone(x.l.phone), x.d.car_name, x.d.amount, x.d.salesperson || '', x.d.is_demo ? t('yes_word') : '']);
    });
    download('silverlake-sales-' + today() + '.csv', csv(rows));
  });
  var exportLeads = indexed(function () {
    var rows = [['col_created', 'col_name', 'col_phone', 'col_email', 'col_car', 'col_budget', 'col_source', 'col_stage', 'col_lost', 'col_assigned',
      'col_lang', 'col_next', 'last_contact', 'col_notes', 'col_sample'].map(t)];
    S.leads.slice().sort(function (a, b) { return a.created_at < b.created_at ? 1 : -1; }).forEach(function (l) {
      var last = lastContact(l);
      rows.push([cairoDay(l.created_at), l.name, showPhone(l.phone), l.email || '', l.car_interest || '', l.budget || '', t('src_' + l.source),
        stageLabel(l.stage), l.lost_reason ? t('lr_' + l.lost_reason) : '', l.assigned_to || '', t('lang_' + l.language), nextDay(l),
        last ? cairoDay(last) : '', l.notes || '', l.is_demo ? t('yes_word') : '']);
    });
    download('silverlake-leads-' + today() + '.csv', csv(rows));
  });

  /* =========================================================================
     6. REPORTS (live, plain CSS and SVG charts)
     ========================================================================= */

  function reportData() {
    var d = today(), ws = weekStart(d), month = d.slice(0, 7);
    var leads = S.leads, closed = leads.filter(function (l) { return l.stage === 'closed'; });
    var withDates = closed.filter(function (l) { return l.closed_at; });
    var avgDays = withDates.length ? Math.round(withDates.reduce(function (s, l) {
      return s + Math.max(0, (Date.parse(l.closed_at) - Date.parse(l.created_at)) / 864e5);
    }, 0) / withDates.length) : null;
    var count = function (list, key) { var o = {}; list.forEach(function (x) { var k = x[key] || ''; o[k] = (o[k] || 0) + 1; }); return o; };
    var people = {};
    S.deals.forEach(function (x) {
      var k = has(x.salesperson) ? x.salesperson : '';
      people[k] = people[k] || { n: 0, sum: 0 };
      people[k].n++; people[k].sum += Number(x.amount) || 0;
    });
    var months = [];
    for (var i = 5; i >= 0; i--) {
      var p = d.split('-').map(Number), m = new Date(Date.UTC(p[0], p[1] - 1 - i, 1)).toISOString().slice(0, 7);
      var inM = S.deals.filter(function (x) { return String(x.deal_date).slice(0, 7) === m; });
      months.push({ m: m, n: inM.length, sum: inM.reduce(function (s, x) { return s + (Number(x.amount) || 0); }, 0) });
    }
    return {
      week: leads.filter(function (l) { return cairoDay(l.created_at) >= ws; }).length,
      month: leads.filter(function (l) { return cairoDay(l.created_at).slice(0, 7) === month; }).length,
      total: leads.length, closed: closed.length, conv: pct(closed.length, leads.length), avgDays: avgDays,
      overdue: S.tasks.filter(function (x) { return !x.done && x.due_date < d && leadById(x.lead_id); }).length,
      bySource: count(leads, 'source'), byStage: count(leads, 'stage'),
      lost: count(leads.filter(function (l) { return l.stage === 'lost'; }), 'lost_reason'),
      people: people, months: months
    };
  }

  function bars(id, items) {
    var max = items.reduce(function (m, x) { return Math.max(m, x.value); }, 0);
    if (!max) return '<p class="ad-empty">' + esc(t('no_data')) + '</p>';
    return '<ul class="crm-bars" id="' + id + '">' + items.map(function (x) {
      return '<li data-k="' + esc(x.k) + '"><span class="crm-bar-label">' + esc(x.label) + '</span>' +
        '<span class="crm-bar-track" aria-hidden="true"><span class="crm-bar-fill" style="width:' + Math.max(2, Math.round(x.value / max * 100)) + '%"></span></span>' +
        '<span class="crm-bar-val">' + esc(x.text) + '</span></li>';
    }).join('') + '</ul>';
  }

  function monthChart(months) {
    var max = months.reduce(function (m, x) { return Math.max(m, x.sum); }, 0);
    var label = function (m) { return new Intl.DateTimeFormat(locale(), { timeZone: 'UTC', month: 'short' }).format(new Date(m + '-15T12:00:00Z')); };
    var W = 600, H = 200, bw = 60, gap = (W - bw * 6) / 7;
    var svg = '<svg class="crm-chart" viewBox="0 0 ' + W + ' ' + (H + 30) + '" aria-hidden="true" focusable="false">' +
      '<line x1="0" y1="' + H + '" x2="' + W + '" y2="' + H + '" class="crm-axis"/>' +
      months.map(function (x, i) {
        var h = max ? Math.round(x.sum / max * (H - 20)) : 0, xPos = gap + i * (bw + gap);
        if (S.lang === 'ar') xPos = W - xPos - bw;
        return '<rect x="' + xPos + '" y="' + (H - h) + '" width="' + bw + '" height="' + h + '" rx="6" class="crm-col-bar"/>' +
          '<text x="' + (xPos + bw / 2) + '" y="' + (H + 20) + '" text-anchor="middle" class="crm-chart-label">' + esc(label(x.m)) + '</text>' +
          (x.n ? '<text x="' + (xPos + bw / 2) + '" y="' + (H - h - 6) + '" text-anchor="middle" class="crm-chart-val">' + x.n + '</text>' : '');
      }).join('') + '</svg>';
    return svg + '<ul class="crm-month-list" id="r-months">' + months.map(function (x) {
      return '<li data-k="' + x.m + '"><span>' + esc(label(x.m)) + ' ' + x.m.slice(0, 4) + '</span><span>' + esc(plural(x.n, 'deal_1', 'deals_word')) + ' · ' + esc(money(x.sum)) + '</span></li>';
    }).join('') + '</ul>';
  }

  function showReports() {
    var r = reportData();
    var people = Object.keys(r.people).sort(function (a, b) { return r.people[b].sum - r.people[a].sum; });
    app.innerHTML =
      '<h1 class="ad-h1">' + esc(t('reports_title')) + '</h1>' +
      '<p class="ad-hint">' + esc(t('reports_hint')) + '</p>' +
      '<div class="crm-stats crm-stats-5" id="r-stats">' +
        stat('week', t('r_week'), r.week) + stat('month', t('r_month'), r.month) +
        '<div class="crm-stat" data-k="conv"><strong>' + r.conv + '%</strong><span>' + esc(t('r_conv')) + '</span><small>' + esc(t('r_conv_hint', { c: r.closed, n: r.total })) + '</small></div>' +
        '<div class="crm-stat" data-k="days"><strong>' + (r.avgDays === null ? '–' : r.avgDays) + '</strong><span>' + esc(t('r_days')) + '</span></div>' +
        stat('overdue', t('r_overdue'), r.overdue, r.overdue > 0) +
      '</div>' +
      '<div class="crm-reports">' +
        card(t('r_source'), bars('r-source', SOURCES.map(function (s) { var n = r.bySource[s] || 0; return { k: s, label: t('src_' + s), value: n, text: String(n) }; }))) +
        card(t('r_stage'), bars('r-stage', STAGES.map(function (s) { var n = r.byStage[s] || 0; return { k: s, label: stageLabel(s), value: n, text: String(n) }; }))) +
        card(t('r_sales'), bars('r-sales', people.map(function (p) {
          return { k: p, label: p || t('unknown'), value: r.people[p].sum || r.people[p].n, text: plural(r.people[p].n, 'deal_1', 'deals_word') + ' · ' + money(r.people[p].sum) };
        }))) +
        card(t('r_lost'), bars('r-lost', LOST.map(function (s) { var n = r.lost[s] || 0; return { k: s, label: t('lr_' + s), value: n, text: String(n) }; }))) +
      '</div>' +
      card(t('r_months'), monthChart(r.months));
  }
  function card(title, body) { return '<section class="ad-card crm-rcard"><h2 class="ad-h3">' + esc(title) + '</h2>' + body + '</section>'; }

  /* =========================================================================
     8. SETTINGS: messages, team, sample data
     ========================================================================= */

  function showSettings() {
    var tp = templates(), names = (S.settings.team && S.settings.team.names) || [];
    var demo = S.leads.filter(function (l) { return l.is_demo; }).length;
    app.innerHTML =
      '<h1 class="ad-h1">' + esc(t('settings_title')) + '</h1>' +
      '<form class="ad-card crm-sec" id="tpl-form" novalidate><h2 class="ad-h3">' + esc(t('tpl_title')) + '</h2>' +
        '<p class="ad-hint">' + esc(t('tpl_hint')) + '</p>' +
        TPL_KEYS.map(function (k) {
          return '<fieldset class="crm-tpl"><legend>' + esc(t('tpl_' + k)) + '</legend><div class="ad-grid2">' +
            '<label class="ad-field"><span>' + esc(t('in_en')) + '</span><textarea name="en_' + k + '" rows="3" maxlength="600" dir="ltr" lang="en">' + esc(tp.en[k]) + '</textarea></label>' +
            '<label class="ad-field"><span>' + esc(t('in_ar')) + '</span><textarea name="ar_' + k + '" rows="3" maxlength="600" dir="rtl" lang="ar">' + esc(tp.ar[k]) + '</textarea></label>' +
          '</div></fieldset>';
        }).join('') +
        '<div class="ad-error" id="tpl-error" role="alert" hidden></div>' +
        '<div class="crm-export"><button type="submit" class="btn btn-wa ad-big" id="tpl-save">' + esc(t('save_tpl')) + '</button>' +
        '<button type="button" class="btn btn-ghost" data-act="tpl-reset">' + esc(t('tpl_reset')) + '</button></div>' +
      '</form>' +
      '<form class="ad-card crm-sec" id="team-form" novalidate><h2 class="ad-h3">' + esc(t('team_title')) + '</h2>' +
        '<p class="ad-hint">' + esc(t('team_hint')) + '</p>' +
        '<ul class="crm-team" id="team-list">' + (names.length ? names : ['']).map(teamRow).join('') + '</ul>' +
        '<button type="button" class="btn btn-ghost" data-act="team-add">+ ' + esc(t('add_name')) + '</button>' +
        '<div class="ad-error" id="team-error" role="alert" hidden></div>' +
        '<button type="submit" class="btn btn-wa ad-big" id="team-save">' + esc(t('save_team')) + '</button>' +
      '</form>' +
      '<section class="ad-card crm-sec" id="demo-sec"><h2 class="ad-h3">' + esc(t('demo_title')) + '</h2>' +
        '<p class="ad-hint">' + esc(t('demo_hint')) + '</p>' +
        '<p class="crm-count" id="demo-count">' + esc(t('demo_count', { n: demo })) + '</p>' +
        '<div class="crm-export">' +
          '<button type="button" class="btn btn-silver" data-act="demo-add">' + esc(t('demo_add')) + '</button>' +
          '<button type="button" class="btn ad-btn-danger-line" data-act="demo-del">' + esc(t('demo_del')) + '</button>' +
        '</div>' +
      '</section>';

    var tf = byId('tpl-form');
    tf.addEventListener('input', function () { S.dirty = true; tf.setAttribute('data-dirty', '1'); });
    tf.addEventListener('submit', function (e) {
      e.preventDefault();
      var out = { en: {}, ar: {} }, bad = false;
      ['en', 'ar'].forEach(function (l) { TPL_KEYS.forEach(function (k) {
        var v = tf.elements[l + '_' + k].value.trim();
        if (!v || v.length > 600) bad = true;
        out[l][k] = v;
      }); });
      var errEl = byId('tpl-error');
      if (bad) { errEl.textContent = t('err_tpl'); errEl.hidden = false; return; }
      errEl.hidden = true;
      var done = setBusy(byId('tpl-save'));
      saveSetting('templates', out).then(function () { S.dirty = false; tf.removeAttribute('data-dirty'); done(); toast(t('saved')); }).catch(function (err) { done(); failed(err, errEl); });
    });
    var mf = byId('team-form');
    mf.addEventListener('input', function () { S.dirty = true; mf.setAttribute('data-dirty', '1'); });
    mf.addEventListener('submit', function (e) {
      e.preventDefault();
      var list = Array.prototype.map.call(mf.querySelectorAll('input[name=person]'), function (i) { return i.value.trim().replace(/\s+/g, ' '); }).filter(has);
      var errEl = byId('team-error');
      var dupe = list.some(function (n, i) { return n.length > 60 || list.indexOf(n) !== i; });
      if (dupe) { errEl.textContent = t('err_team'); errEl.hidden = false; return; }
      errEl.hidden = true;
      var done = setBusy(byId('team-save'));
      saveSetting('team', { names: list }).then(function () { S.dirty = false; mf.removeAttribute('data-dirty'); done(); toast(t('saved')); }).catch(function (err) { done(); failed(err, errEl); });
    });
  }
  function teamRow(n) {
    return '<li><label class="ad-field"><span class="sr-only">' + esc(t('person')) + '</span><input type="text" name="person" maxlength="60" value="' + esc(n) + '"></label>' +
      '<button type="button" class="btn btn-ghost btn-sm" data-act="team-remove">' + esc(t('remove')) + '</button></li>';
  }

  /* ---------- Sample data (is_demo = true only; test phone numbers 0100 000 00XX) ---------- */

  function sampleCars() {
    var list = carNames();
    return list.length >= 3 ? list : list.concat(['BYD Seal', 'Zeekr 001', 'Mercedes EQS', 'BYD Song Plus', 'Deepal S07']).slice(0, 5);
  }

  // About 15 leads across every stage, with calls, 3 closed deals and tasks. Dates count back from today (Cairo).
  function sampleData() {
    var d = today(), cars = sampleCars(), team = (S.settings.team && S.settings.team.names) || [];
    var A = team[0] || 'Mostafa', B = team[1] || 'Nour';
    var car = function (i) { return cars[i % cars.length]; };
    var at = function (n, hour) { return new Date(Date.parse(addDays(d, -n) + 'T00:00:00Z') + ((hour || 10) - 2) * 36e5).toISOString(); };
    // n, name, lang, stage, source, car, created days ago, extra
    var L = [
      [1, 'Ahmed Hassan', 'en', 'new', 'website_contact', 0, 0, { notes: 'Asked about paying in installments.' }],
      [2, 'منى السيد', 'ar', 'new', 'website_car', 1, 0, {}],
      [3, 'Omar Khaled', 'en', 'new', 'social', 2, 1, {}],
      [4, 'ياسمين عادل', 'ar', 'new', 'walk_in', 3, 3, { budget: '2,000,000' }],
      [5, 'Mahmoud Fathy', 'en', 'contacted', 'website_contact', 0, 6, { assigned_to: A }],
      [6, 'نورهان مصطفى', 'ar', 'contacted', 'referral', 1, 10, { assigned_to: B }],
      [7, 'Karim Adel', 'en', 'contacted', 'social', 2, 4, { assigned_to: A }],
      [8, 'سارة إبراهيم', 'ar', 'contacted', 'website_car', 3, 15, { assigned_to: B, budget: '3,000,000' }],
      [9, 'Youssef Samir', 'en', 'visit', 'walk_in', 4, 12, { assigned_to: A }],
      [10, 'هبة علي', 'ar', 'visit', 'website_contact', 0, 20, { assigned_to: B }],
      [11, 'Tamer Nabil', 'en', 'closed', 'referral', 1, 40, { assigned_to: A }],
      [12, 'دينا رأفت', 'ar', 'closed', 'social', 2, 70, { assigned_to: B }],
      [13, 'Hany Mourad', 'en', 'closed', 'walk_in', 3, 120, { assigned_to: A }],
      [14, 'ريهام سعيد', 'ar', 'lost', 'website_contact', 4, 30, { lost_reason: 'price' }],
      [15, 'Sherif Gamal', 'en', 'lost', 'other', 0, 25, { lost_reason: 'bought_elsewhere' }]
    ];
    var deals = { 11: [3, 1850000, A], 12: [45, 2450000, B], 13: [95, 3100000, A] };
    var leads = L.map(function (x) {
      var n = x[0], deal = deals[n];
      return Object.assign({
        name: x[1], phone: '010000000' + (n < 10 ? '0' + n : n), language: x[2], stage: x[3], source: x[4], car_interest: car(x[5]),
        created_at: at(x[6], 9 + (n % 8)), stage_changed_at: at(deal ? deal[0] : Math.max(0, x[6] - 2)),
        closed_at: deal ? at(deal[0], 14) : null, notes: '', is_demo: true
      }, x[7]);
    });
    // Calls: [lead n, days ago, kind, outcome, notes, next date (days from today) or null]
    var C2 = [
      [5, 5, 'call', 'interested', 'Wants a test drive next week.', 0],
      [6, 8, 'call', 'no_answer', '', null], [6, 7, 'whatsapp', 'asked_later', 'Busy until the end of the month.', -2],
      [7, 3, 'call', 'answered', 'Comparing with another brand.', 3],
      [8, 12, 'call', 'interested', 'Asked for the finance options.', -1],
      [9, 10, 'call', 'booked_visit', 'Coming on Saturday with his wife.', null], [9, 7, 'visit', 'interested', 'Liked the car, asked for a better price.', 0],
      [10, 18, 'call', 'answered', '', null], [10, 14, 'visit', 'interested', 'Test drive done.', 2],
      [11, 38, 'call', 'interested', '', null], [11, 30, 'visit', 'booked_visit', 'Second visit with the family.', null],
      [12, 65, 'call', 'answered', '', null], [13, 110, 'visit', 'interested', '', null],
      [14, 28, 'call', 'not_interested', 'Price too high for now.', null], [15, 22, 'call', 'no_answer', '', null]
    ];
    var calls = C2.map(function (c) {
      return { n: c[0], created_at: at(c[1], 12), created_by: 'sample', kind: c[2], outcome: c[3], notes: c[4], next_action: null,
        next_date: c[5] === null ? null : addDays(d, c[5]) };
    });
    var tasks = [];
    calls.forEach(function (c) { if (c.next_date) tasks.push({ n: c.n, kind: 'follow_up', due_date: c.next_date, done: false, note: '' }); });
    var dealRows = Object.keys(deals).map(function (k) {
      var x = deals[k], day = addDays(d, -x[0]);
      tasks.push({ n: +k, kind: 'after_sale_check', due_date: addDays(day, 3), done: addDays(day, 3) < addDays(d, -7), note: 'Thank you / how is the car?' });
      tasks.push({ n: +k, kind: 'service_reminder', due_date: addDays(day, 90), done: false, note: '' });
      tasks.push({ n: +k, kind: 'custom', due_date: addDays(day, 365), done: false, note: YEARLY });
      return { n: +k, deal_date: day, salesperson: x[2], car_name: leads[k - 1].car_interest, amount: x[1], notes: '', is_demo: true };
    });
    tasks.forEach(function (x) { x.is_demo = true; x.done_at = x.done ? dayToTs(x.due_date) : null; });
    return { leads: leads, calls: calls, deals: dealRows, tasks: tasks };
  }

  function addSample(btn) {
    if (S.leads.some(function (l) { return l.is_demo; })) { toast(t('demo_exists'), true); return; }
    var done = setBusy(btn), data = sampleData();
    ins('crm_leads', data.leads).then(function (rows) {
      var byPhone = {};
      rows.forEach(function (r) { byPhone[r.phone] = r.id; });
      var id = function (n) { return byPhone[data.leads[n - 1].phone]; };
      var strip = function (list) { return list.map(function (x) { var o = Object.assign({}, x); o.lead_id = id(x.n); delete o.n; return o; }); };
      return ins('crm_calls', strip(data.calls))
        .then(function () { return ins('crm_deals', strip(data.deals)); })
        .then(function () { return ins('crm_tasks', strip(data.tasks)); })
        .then(function () { return Promise.all(rows.map(function (l) { return syncNext(leadById(l.id)); })); });
    }).then(function () { toast(t('demo_added')); route(true); }).catch(function (e) { done(); failed(e); });
  }

  function deleteSample(btn) {
    var ids = S.leads.filter(function (l) { return l.is_demo; }).map(function (l) { return l.id; });
    if (!ids.length) { toast(t('demo_none')); return; }
    ask({ title: t('demo_del_title'), text: t('demo_del_text', { n: ids.length }), yes: t('del_yes'), danger: true }).then(function (y) {
      if (!y) return;
      var done = setBusy(btn, '…');
      var chunks = [];
      for (var i = 0; i < ids.length; i += 100) chunks.push(ids.slice(i, i + 100));
      // Only sample rows: rows of sample leads (the database also deletes them by cascade), then the sample leads themselves.
      Promise.all(chunks.map(function (part) {
        return Promise.all(['crm_calls', 'crm_tasks', 'crm_deals'].map(function (tb) { return q(sb.from(tb).delete().in('lead_id', part)); }));
      }))
        .then(function () { return Promise.all(['crm_tasks', 'crm_deals'].map(function (tb) { return q(sb.from(tb).delete().eq('is_demo', true)); })); })
        .then(function () { return q(sb.from('crm_leads').delete().eq('is_demo', true)); })
        .then(function () {
          var keep = {};
          S.leads = S.leads.filter(function (l) { if (!l.is_demo) keep[l.id] = 1; return !l.is_demo; });
          S.calls = S.calls.filter(function (x) { return keep[x.lead_id]; });
          S.tasks = S.tasks.filter(function (x) { return keep[x.lead_id] && !x.is_demo; });
          S.deals = S.deals.filter(function (x) { return keep[x.lead_id] && !x.is_demo; });
          toast(t('demo_deleted'));
          route(true);
        })
        .catch(function (e) { done(); failed(e); });
    });
  }

  /* =========================================================================
     Clicks, changes and typing (one listener each for the whole page)
     ========================================================================= */

  app.addEventListener('click', function (e) {
    // A Clients row or a Board card: a click anywhere on it opens the page (its name link is there for the keyboard).
    var row = e.target.closest('[data-href]');
    if (row && !e.target.closest('a, button, select, label, input')) { go(row.dataset.href); return; }
    var b = e.target.closest('[data-act]');
    if (!b || b.tagName === 'SELECT' || b.tagName === 'INPUT') return;
    var act = b.dataset.act, lead = leadById((parseHash().id) || '');
    switch (act) {
      case 'reload': location.reload(); break;
      case 'relogin': S.dirty = false; showLogin(); break;
      case 'more': {
        var mk = b.dataset.id;
        S.more[mk] = shown(mk) + MORE[mk.split(':')[0]];
        if (mk === 'leads') renderLeadList(); else if (mk === 'deals') renderDeals(); else route(true);
        break;
      }
      case 'task-done': taskDone(b.dataset.id, b); break;
      case 'task-tomorrow': taskMove(b.dataset.id, addDays(today(), 1), b); break;
      case 'stage': moveStage(lead, b.dataset.stage); break;
      case 'wa': if (lead) waBox(lead, b.dataset.key); break;
      case 'del-lead': if (lead) deleteLead(lead, b); break;
      case 'del-client': if (lead) deleteLead(lead, b, true); break;
      case 'move-back': if (lead) moveBack(lead, b); break;
      case 'edit-lead': {
        if (!lead) break;
        S.editLead = lead.id;
        afterDraw(route(true), '#details-form [name=name]');
        break;
      }
      case 'edit-cancel': {
        var cf = byId('details-form');
        if (cf) cf.removeAttribute('data-dirty');
        S.editLead = null; S.dirty = false;
        afterDraw(route(true), '[data-act=edit-lead]');
        break;
      }
      case 'quick-date': {
        var inp = byId('log-form').elements.next_date;
        inp.value = b.dataset.days ? addDays(today(), Number(b.dataset.days)) : '';
        break;
      }
      case 'csv-deals': exportDeals(); break;
      case 'csv-leads': exportLeads(); break;
      case 'team-add': {
        var ul = byId('team-list');
        ul.insertAdjacentHTML('beforeend', teamRow(''));
        ul.lastElementChild.querySelector('input').focus();
        break;
      }
      case 'team-remove': { var li = b.closest('li'); if (li) li.remove(); S.dirty = true; byId('team-form').setAttribute('data-dirty', '1'); break; }
      case 'tpl-reset': {
        var f = byId('tpl-form');
        ['en', 'ar'].forEach(function (l) { TPL_KEYS.forEach(function (k) { f.elements[l + '_' + k].value = TPL_DEFAULT[l][k]; }); });
        S.dirty = true;
        f.setAttribute('data-dirty', '1');
        break;
      }
      case 'demo-add': addSample(b); break;
      case 'demo-del': deleteSample(b); break;
    }
  });

  app.addEventListener('change', function (e) {
    var el = e.target;
    if (el.dataset.act === 'task-date' && el.value) taskMove(el.dataset.id, el.value, el);
    else if (el.dataset.act === 'move' && el.value) {
      var l = leadById(el.dataset.id), to = el.value;
      el.value = '';
      moveStage(l, to);
    } else if (/^f-(stage|source|assigned|show|sort)$/.test(el.id)) {
      S.f[el.id.slice(2)] = el.value;
      delete S.more.leads;
      renderLeadList();
    }
  });

  app.addEventListener('input', function (e) {
    if (e.target.id === 'f-q') { S.f.q = e.target.value; delete S.more.leads; renderLeadList(); }
    else if (e.target.id === 'c-q') { S.cq = e.target.value; delete S.more.deals; renderDeals(); }
  });

  /* =========================================================================
     Start
     ========================================================================= */

  var startLang = 'en';
  try { startLang = localStorage.getItem('sl_crm_lang') || ((navigator.language || '').indexOf('ar') === 0 ? 'ar' : 'en'); } catch (e) { startLang = 'en'; }
  setLang(startLang, false);

  if (!sb) {
    app.innerHTML = '<section class="ad-card"><h1>' + esc(t('cannot_load')) + '</h1><p class="ad-error">' + esc(t('cannot_start')) + '</p></section>';
    return;
  }

  sb.auth.onAuthStateChange(function (event) {
    if (event === 'SIGNED_OUT' && S.user) signedOutNow();
  });

  withTimeout(sb.auth.getSession())
    .then(function (r) {
      var s = r && r.data && r.data.session;
      if (s && s.user) return startSignedIn(s.user);
      showLogin();
    })
    .catch(function (err) { showLogin(friendly(err)); });
})();

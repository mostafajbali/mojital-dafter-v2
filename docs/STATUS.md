# MOJITAL DAFTER — حالة المشروع

- **المسار**: `D:\MOJITAL-DEV\MOJITAL-DAFTER-NEW` (مستقل بالكامل عن المشروع القديم)
- **مشروع اختبار Supabase المستقل**: `mojital-dafter-v2-test` (`qdwikzlwhcvntpilkmdn`, `eu-central-1`) — 4 ترحيلات مطبّقة، 0 تحذيرات أمنية في Supabase Advisors.
- **نتائج التحقق الفعلي**:
  - `npm run typecheck`: ناجح (0 أخطاء)
  - `npm test`: ناجح (5/5 ملفات، 25/25 اختباراً)
  - `npm run test:cloud`: ناجح (5/5 اختبارات سحابية حية: RLS، Auth، Constraints/Triggers، مزامنة جهازين، تعارضات، حذف نهائي، خزينة AES-GCM، وRealtime)
  - `npm run build`: ناجح
  - `npm run test:e2e`: ناجح (3/3 اختبارات Playwright على Chrome: سطح المكتب، الهاتف، ومزامنة حية بين متصفحين مع استعادة الجلسة وفك تشفير الخزينة)
- **النشر السحابي المستقل (Vercel)**:
  - **الرابط المباشر**: `https://mojital-dafter-v2.vercel.app`
  - **المشروع**: `mojital-dafter-v2` (`prj_58znkR0BMuYfDVFOaflnLNQ7sRQd`) — مستقل بالكامل عن `mojital-dafter-staging`
  - **معرّف النشر**: `dpl_56UY99LfA5tzM8ExkMUi1LRn9CmB` (الحالة: `READY`)
- **الإشعارات والتنبيهات**: تم تفعيل تنبيهات انتهاء الاشتراك المرتبطة مباشرة باسم المشترك ورقم واتسابه (مع زر مراسلة واتساب سريع)، بالإضافة إلى نظام إشعارات الموبايل الحقيقية (**Web Push** عبر `push-reminders` Edge Function + `pg_cron` مرتين يومياً الساعة 9 صباحاً و6 مساءً بتوقيت فلسطين).
- **الجاهزية**: يعمل حياً على الإنترنت (`https://mojital-dafter-v2.vercel.app`) بحساب المالك الوحيد الفعلي (`mojitalsolutions@gmail.com`)، وتم نقل كامل بيانات المتجر الحقيقية من `mojital-dafter` و`Dafter Staging` بأمان: 16 عميلاً، 8 موردين، 17 حساباً رقمياً (16 مباعاً + 1 مخزون متاح)، 16 عملية بيع (`450 ILS`)، 11 دفعة واردة (`341 ILS`)، و2 مصاريف إعلانات (`120 ILS`) مع استبعاد البيانات التجريبية ودون المساس بالموقع القديم. يتبقى اختيارياً ضبط `BACKUP_CRON_SECRET` لتفعيل النسخ الاحتياطي الجدولي اليومي.

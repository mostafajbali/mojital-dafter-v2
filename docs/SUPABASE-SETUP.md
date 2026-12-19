# MOJITAL DAFTER — دليل إعداد قاعدة بيانات Supabase الجديدة والمستقلة

هذا المشروع مستقل بالكامل ولا يتصل بقاعدة بيانات المشروع القديم.

## خطوات إنشاء وربط مشروع Supabase جديد

1. أنشئ مشروعاً جديداً في [Supabase Dashboard](https://supabase.com/dashboard) باسم مثل `mojital-dafter-v2`.
2. من **SQL Editor**، نفّذ ملفات الترحيل بالترتيب التالي:
   - `supabase/migrations/0001_initial_schema.sql`
   - `supabase/migrations/0002_rls_and_security.sql`
   - `supabase/migrations/0003_functions_and_integrity.sql`
   - `supabase/migrations/0004_security_hardening_and_indexes.sql`
3. من **Authentication → Users**، أنشئ حساب المالك الوحيد (البريد الإلكتروني وكلمة المرور)، ثم انسخ `User UID`.
4. نفّذ هذا الأمر في **SQL Editor** لتسجيل المالك الوحيد في جدول `app_owners` (لا يستطيع أي مستخدم غير مسجل هنا قراءة أو كتابة أي صف بفضل RLS):
   ```sql
   INSERT INTO public.app_owners (user_id, email)
   VALUES ('PUT_YOUR_AUTH_USER_UUID_HERE', 'owner@mojital.com');
   ```
5. انسخ `.env.example` إلى `.env.local` وضع `VITE_SUPABASE_URL` و`VITE_SUPABASE_ANON_KEY` الخاصة بالمشروع **الجديد** فقط.
6. (اختياري للنسخ الاحتياطي السحابي الجدولي) انشر الدالة `supabase/functions/scheduled-backup` وجدول استدعاءها يومياً عبر Supabase Cron مع ترويسة `x-backup-secret`.

# MOJITAL DAFTER

نظام إدارة داخلي متكامل ومستقل لمتجر **MOJITAL** للخدمات والاشتراكات الرقمية (واجهة عربية RTL، عمل Offline-First مع مزامنة تلقائية عبر Supabase، ومحرك مالي دقيق).

## التشغيل المحلي
```powershell
npm install
npm run dev
```

## الاختبارات والبناء
```powershell
npm run typecheck
npm test
npm run build
```

## ربط قاعدة بيانات Supabase الجديدة والمستقلة
راجع الدليل الكامل في [docs/SUPABASE-SETUP.md](docs/SUPABASE-SETUP.md) وانسخ `.env.example` إلى `.env.local` بقيم المشروع الجديد فقط.

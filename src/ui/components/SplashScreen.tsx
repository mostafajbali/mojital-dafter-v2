export function SplashScreen() {
  return (
    <div className="splash-screen" role="status" aria-live="polite" aria-label="جارٍ تحميل MOJITAL DAFTER">
      <div className="ambient-orb gold" aria-hidden="true" />
      <div className="ambient-orb teal" aria-hidden="true" />
      <div className="splash-card">
        <div className="brand-halo">
          <img src="/brand/mojital-logo-badge.jpg" alt="شعار موجيتال" />
        </div>
        <h1 className="splash-title">MOJITAL DAFTER</h1>
        <p className="splash-sub">موجيتال للخدمات والحلول الرقمية — جارٍ تهيئة النظام والبيانات...</p>
        <div className="splash-loader" aria-hidden="true">
          <div className="splash-loader-bar" />
        </div>
      </div>
    </div>
  );
}

import React from 'react';
import { Eye, EyeOff, Lock, Mail, LogIn, WifiOff } from 'lucide-react';
import { motion } from 'motion/react';
import { getSupabaseClient, isSupabaseConfigured } from '../../data/supabaseClient';

export function LoginScreen({
  onAuthenticated,
  onContinueOffline,
}: {
  onAuthenticated: (email: string) => void;
  onContinueOffline: () => void;
}) {
  const [email, setEmail] = React.useState('');
  const [password, setPassword] = React.useState('');
  const [showPwd, setShowPwd] = React.useState(false);
  const [busy, setBusy] = React.useState(false);
  const [error, setError] = React.useState<string | null>(null);

  const cloudReady = isSupabaseConfigured();

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cloudReady) {
      onContinueOffline();
      return;
    }
    const client = getSupabaseClient();
    if (!client) return;

    setBusy(true);
    setError(null);
    try {
      const { data, error: authErr } = await client.auth.signInWithPassword({
        email: email.trim(),
        password,
      });
      if (authErr || !data.user) {
        setError(authErr?.message === 'Invalid login credentials'
          ? 'البريد الإلكتروني أو كلمة المرور غير صحيحة.'
          : authErr?.message || 'تعذر تسجيل الدخول.');
        return;
      }
      // Verify the signed-in user is registered in public.app_owners (strict single-owner check)
      const { data: ownerRow } = await client
        .from('app_owners')
        .select('user_id')
        .eq('user_id', data.user.id)
        .maybeSingle();
      if (!ownerRow) {
        await client.auth.signOut();
        setError('هذا الحساب غير مصرح له بالدخول إلى نظام MOJITAL DAFTER.');
        return;
      }
      onAuthenticated(data.user.email ?? email.trim());
    } catch (err) {
      setError(err instanceof Error ? err.message : 'تعذر الاتصال بخدمة المصادقة.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="auth-screen">
      <div className="ambient-orb gold" aria-hidden="true" />
      <div className="ambient-orb teal" aria-hidden="true" />

      <motion.div
        className="auth-card"
        initial={{ opacity: 0, y: 20, scale: 0.96 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 260, damping: 24 }}
      >
        <div className="auth-header">
          <img src="/brand/mojital-logo-badge.jpg" alt="شعار موجيتال" className="auth-logo" />
          <h1 className="splash-title" style={{ fontSize: 23 }}>MOJITAL DAFTER</h1>
          <p className="page-sub" style={{ marginTop: 4 }}>
            بوابة إدارة متجر موجيتال للخدمات والحلول الرقمية
          </p>
        </div>

        {error ? <div className="alert-box alert-danger">{error}</div> : null}

        <form onSubmit={handleSubmit} style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
          <div className="form-field">
            <label htmlFor="login-email" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Mail size={14} /> البريد الإلكتروني للمالك
            </label>
            <input
              id="login-email"
              type="email"
              className="ltr"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              placeholder="name@example.com"
              required
              autoComplete="email"
            />
          </div>

          <div className="form-field">
            <label htmlFor="login-password" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Lock size={14} /> كلمة المرور
            </label>
            <div className="password-input-wrap">
              <input
                id="login-password"
                type={showPwd ? 'text' : 'password'}
                className="password-input"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                placeholder="••••••••••••"
                required
                autoComplete="current-password"
              />
              <button
                type="button"
                className="password-toggle-btn"
                aria-label={showPwd ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                aria-pressed={showPwd}
                title={showPwd ? 'إخفاء كلمة المرور' : 'إظهار كلمة المرور'}
                onClick={() => setShowPwd((v) => !v)}
              >
                {showPwd ? <EyeOff size={17} /> : <Eye size={17} />}
              </button>
            </div>
          </div>

          <button type="submit" className="btn btn-primary" style={{ height: 42, marginTop: 4 }} disabled={busy}>
            <LogIn size={16} />
            {busy ? 'جارٍ التحقق وتسجيل الدخول...' : 'تسجيل الدخول إلى لوحة التحكم'}
          </button>
        </form>

        {!cloudReady ? (
          <div style={{ marginTop: 16, paddingTop: 14, borderTop: '1px solid var(--border-color)', textAlign: 'center' }}>
            <button
              type="button"
              className="btn btn-sm"
              style={{ width: '100%' }}
              onClick={onContinueOffline}
            >
              <WifiOff size={14} /> الدخول بالوضع المحلي (Offline / بدون سحابة)
            </button>
          </div>
        ) : (
          <div style={{ marginTop: 14, textAlign: 'center', fontSize: 12, color: 'var(--text-muted)' }}>
            نظام خاص محمي بالكامل — الدخول مقتصر على حساب المالك المصرح به فقط.
          </div>
        )}
      </motion.div>
    </div>
  );
}

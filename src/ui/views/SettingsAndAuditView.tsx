import React from 'react';
import { Lock, Unlock, Download, Upload, RefreshCw, Cloud, BellRing, BellOff, Send } from 'lucide-react';
import type { StoreSnapshot, SyncConflict } from '../../domain/types';
import { dafterRepo } from '../../data/repository';
import { validateBackupFile } from '../../domain/csv';
import { getSupabaseClient, isSupabaseConfigured } from '../../data/supabaseClient';
import {
  disableMobilePush,
  enableMobilePush,
  getPushStatus,
  invokePushReminders,
  type PushStatusInfo,
} from '../../data/pushClient';
import { ACTION_LABELS, ENTITY_TYPE_LABELS } from '../../domain/finance';

import { EmptyState } from '../components/SharedUi';

export function SettingsAndAuditView({
  snapshot,
  conflicts,
  onNotify,
}: {
  snapshot: StoreSnapshot;
  conflicts: SyncConflict[];
  onNotify: (msg: string, type?: 'success' | 'error') => void;
}) {
  const [passphrase, setPassphrase] = React.useState('');
  const [oldPass, setOldPass] = React.useState('');
  const [newPass, setNewPass] = React.useState('');
  const [authEmail, setAuthEmail] = React.useState('');
  const [authPassword, setAuthPassword] = React.useState('');
  const [signedInEmail, setSignedInEmail] = React.useState<string | null>(null);
  const [pushState, setPushState] = React.useState<PushStatusInfo>({
    supported: false,
    iosNeedsInstall: false,
    permission: 'unsupported',
    subscribed: false,
  });
  const [pushBusy, setPushBusy] = React.useState(false);

  const refreshPushState = React.useCallback(async () => {
    setPushState(await getPushStatus());
  }, []);

  React.useEffect(() => {
    void refreshPushState();
  }, [refreshPushState]);

  React.useEffect(() => {
    const client = getSupabaseClient();
    if (!client) return;
    client.auth.getUser().then(({ data }) => {
      setSignedInEmail(data.user?.email ?? null);
    });
    const { data: sub } = client.auth.onAuthStateChange((_event, session) => {
      setSignedInEmail(session?.user?.email ?? null);
    });
    return () => sub.subscription.unsubscribe();
  }, []);

  const handleExportBackup = async () => {
    const json = await dafterRepo.exportBackupJson();
    const blob = new Blob([json], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `mojital-dafter-backup-${new Date().toISOString().slice(0, 10)}.json`;
    a.click();
    URL.revokeObjectURL(url);
    onNotify('تم تصدير النسخة الاحتياطية (كلمات المرور تبقى مشفرة بـ AES-GCM).', 'success');
  };

  const handleImportBackup = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      validateBackupFile(file);
      const text = await file.text();
      const { counts } = await dafterRepo.importBackupJson(text);
      onNotify(`تمت استعادة النسخة الاحتياطية (${counts.sales} عملية بيع، ${counts.accounts} حساب).`, 'success');
    } catch (err) {
      onNotify(err instanceof Error ? err.message : 'فشلت استعادة النسخة الاحتياطية.', 'error');
    } finally {
      e.target.value = '';
    }
  };

  const handleSupabaseLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    const client = getSupabaseClient();
    if (!client) return;
    const { data, error } = await client.auth.signInWithPassword({
      email: authEmail.trim(),
      password: authPassword,
    });
    if (error) {
      onNotify(`فشل تسجيل الدخول: ${error.message}`, 'error');
      return;
    }
    setSignedInEmail(data.user?.email ?? null);
    setAuthPassword('');
    onNotify('تم تسجيل الدخول إلى Supabase وبدء المزامنة التلقائية.', 'success');
    void dafterRepo.syncNow();
  };

  return (
    <div>
      <div className="page-header">
        <div>
          <h1 className="page-title">الأمان، المزامنة، النسخ الاحتياطي، وسجل النشاط</h1>
          <p className="page-sub">إدارة خزينة كلمات المرور، المزامنة السحابية المستقلة، وحل التعارضات</p>
        </div>
      </div>

      <div className="grid-2">
        {/* AES-GCM Vault */}
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              {dafterRepo.isVaultUnlocked() ? <Unlock size={16} /> : <Lock size={16} />} خزينة كلمات مرور الحسابات (AES-GCM)
            </h2>
          </div>
          <div className="panel-body">
            <p style={{ marginTop: 0, color: 'var(--text-secondary)', fontSize: 13 }}>
              تُشفر كلمات مرور الحسابات الرقمية محلياً بمفتاح مشتق من عبارة مرورك (لا يُحفظ المفتاح أبداً داخل الكود أو في السحابة).
            </p>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                type="password"
                value={passphrase}
                onChange={(e) => setPassphrase(e.target.value)}
                placeholder="أدخل عبارة مرور الخزينة (6 أحرف فأكثر)"
                style={{ flex: 1, border: '1px solid var(--border-strong)', borderRadius: 6, padding: '8px 10px' }}
              />
              <button
                type="button"
                className="btn btn-primary"
                onClick={async () => {
                  try {
                    await dafterRepo.unlockVault(passphrase);
                    setPassphrase('');
                    onNotify('تم التحقق من عبارة المرور وفتح خزينة التشفير.', 'success');
                  } catch (err) {
                    onNotify(err instanceof Error ? err.message : 'تعذر فتح الخزينة.', 'error');
                  }
                }}
              >
                فتح الخزينة
              </button>
              {dafterRepo.isVaultUnlocked() ? (
                <button
                  type="button"
                  className="btn"
                  onClick={() => {
                    dafterRepo.lockVault();
                    onNotify('تم قفل الخزينة.', 'success');
                  }}
                >
                  قفل
                </button>
              ) : null}
            </div>
            {dafterRepo.isVaultUnlocked() ? (
              <div style={{ marginTop: 12, paddingTop: 12, borderTop: '1px solid var(--border-color)', display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                <input
                  type="password"
                  value={oldPass}
                  onChange={(e) => setOldPass(e.target.value)}
                  placeholder="عبارة المرور الحالية"
                  style={{ flex: 1, minWidth: 140, border: '1px solid var(--border-strong)', borderRadius: 6, padding: '6px 10px' }}
                />
                <input
                  type="password"
                  value={newPass}
                  onChange={(e) => setNewPass(e.target.value)}
                  placeholder="عبارة المرور الجديدة"
                  style={{ flex: 1, minWidth: 140, border: '1px solid var(--border-strong)', borderRadius: 6, padding: '6px 10px' }}
                />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={async () => {
                    try {
                      const count = await dafterRepo.changeVaultPassphrase(oldPass, newPass);
                      setOldPass('');
                      setNewPass('');
                      onNotify(`تم تغيير عبارة المرور وإعادة تشفير ${count} حساباً.`, 'success');
                    } catch (err) {
                      onNotify(err instanceof Error ? err.message : 'تعذر تغيير عبارة المرور.', 'error');
                    }
                  }}
                >
                  تغيير العبارة
                </button>
              </div>
            ) : null}
          </div>
        </div>

        {/* Supabase Auth & Cloud Sync */}
        <div className="panel">
          <div className="panel-header">
            <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
              <Cloud size={16} /> المزامنة السحابية (Supabase المستقل)
            </h2>
          </div>
          <div className="panel-body">
            {!isSupabaseConfigured() ? (
              <div className="alert-box alert-info" style={{ marginBottom: 0 }}>
                يعمل النظام حالياً في الوضع <strong>المحلي الآمن (Offline-First IndexedDB)</strong>. لتفعيل
                المزامنة السحابية مع مشروع Supabase الجديد، أضف <code>VITE_SUPABASE_URL</code> و
                <code>VITE_SUPABASE_ANON_KEY</code> في <code>.env.local</code> واتبع دليل{' '}
                <code>docs/SUPABASE-SETUP.md</code>.
              </div>
            ) : signedInEmail ? (
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div>
                  مسجل الدخول كمالك: <strong className="ltr">{signedInEmail}</strong>
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-sm" onClick={() => void dafterRepo.syncNow()}>
                    <RefreshCw size={13} /> فحص المزامنة
                  </button>
                  <button
                    type="button"
                    className="btn btn-sm btn-danger-outline"
                    onClick={async () => {
                      await dafterRepo.clearLocalDataOnSignOut();
                      await getSupabaseClient()?.auth.signOut();
                      setSignedInEmail(null);
                    }}
                  >
                    تسجيل الخروج
                  </button>
                </div>
              </div>
            ) : (
              <form onSubmit={handleSupabaseLogin} className="form-grid">
                <div className="form-field">
                  <label>بريد المالك</label>
                  <input type="email" className="ltr" value={authEmail} onChange={(e) => setAuthEmail(e.target.value)} required />
                </div>
                <div className="form-field">
                  <label>كلمة المرور</label>
                  <input type="password" className="ltr" value={authPassword} onChange={(e) => setAuthPassword(e.target.value)} required />
                </div>
                <div className="form-field full">
                  <button type="submit" className="btn btn-primary">تسجيل الدخول وتفعيل المزامنة</button>
                </div>
              </form>
            )}
          </div>
        </div>
      </div>

      {/* Mobile Push Notifications */}
      <div className="panel">
        <div className="panel-header">
          <h2 className="panel-title" style={{ display: 'flex', alignItems: 'center', gap: 6 }}>
            <BellRing size={16} /> إشعارات الموبايل التلقائية (Web Push — والتطبيق مغلق)
          </h2>
          <span className={`badge ${pushState.subscribed ? 'badge-success' : 'badge-warn'}`}>
            {pushState.subscribed ? 'مفعّلة على هذا الجهاز' : 'غير مفعّلة بعد'}
          </span>
        </div>
        <div className="panel-body" style={{ display: 'flex', flexDirection: 'column', gap: 12 }}>
          <p style={{ margin: 0, color: 'var(--text-secondary)', fontSize: 13 }}>
            تُرسل لك تنبيهات يومية تلقائية (الساعة 9 صباحاً و6 مساءً) عند بقاء 3 أيام أو يوم واحد على انتهاء أي اشتراك مع اسم المشترك، وعند لمس الإشعار يفتح ملف المشترك مباشرة لمراسلته عبر واتساب.
          </p>
          {pushState.iosNeedsInstall ? (
            <div className="alert-box alert-warn">
              على آيفون: أضف التطبيق للشاشة الرئيسية أولاً (زر المشاركة ← إضافة إلى الصفحة الرئيسية)، ثم افتحه من أيقونته واضغط تفعيل الإشعارات.
            </div>
          ) : null}
          <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            {!pushState.subscribed ? (
              <button
                type="button"
                className="btn btn-primary"
                disabled={pushBusy}
                onClick={async () => {
                  setPushBusy(true);
                  try {
                    const res = await enableMobilePush();
                    onNotify(res.message, res.ok ? 'success' : 'error');
                    await refreshPushState();
                  } finally {
                    setPushBusy(false);
                  }
                }}
              >
                <BellRing size={15} /> {pushBusy ? 'جارٍ التفعيل...' : 'تفعيل إشعارات الموبايل على هذا الجهاز'}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  className="btn btn-primary"
                  disabled={pushBusy}
                  onClick={async () => {
                    setPushBusy(true);
                    try {
                      const res = await invokePushReminders('test');
                      onNotify(res.message, res.ok ? 'success' : 'error');
                    } finally {
                      setPushBusy(false);
                    }
                  }}
                >
                  <Send size={14} /> إرسال إشعار تجريبي الآن
                </button>
                <button
                  type="button"
                  className="btn"
                  disabled={pushBusy}
                  onClick={async () => {
                    setPushBusy(true);
                    try {
                      const res = await invokePushReminders('check_now');
                      onNotify(res.message, res.ok ? 'success' : 'error');
                    } finally {
                      setPushBusy(false);
                    }
                  }}
                >
                  <RefreshCw size={14} /> فحص تنبيهات الـ 3 أيام الآن
                </button>
                <button
                  type="button"
                  className="btn btn-danger-outline"
                  disabled={pushBusy}
                  onClick={async () => {
                    setPushBusy(true);
                    try {
                      await disableMobilePush();
                      await refreshPushState();
                      onNotify('تم إيقاف الإشعارات على هذا الجهاز.', 'success');
                    } finally {
                      setPushBusy(false);
                    }
                  }}
                >
                  <BellOff size={14} /> إيقاف على هذا الجهاز
                </button>
              </>
            )}
          </div>
        </div>
      </div>

      {/* Backup & Restore */}
      <div className="panel">
        <div className="panel-header"><h2 className="panel-title">النسخ الاحتياطي واستعادة البيانات</h2></div>
        <div className="panel-body" style={{ display: 'flex', gap: 12, flexWrap: 'wrap', alignItems: 'center' }}>
          <button type="button" className="btn btn-primary" onClick={handleExportBackup}>
            <Download size={15} /> تصدير نسخة احتياطية JSON
          </button>
          <label className="btn" style={{ cursor: 'pointer' }}>
            <Upload size={15} /> استعادة من نسخة احتياطية
            <input type="file" accept=".json" onChange={handleImportBackup} style={{ display: 'none' }} />
          </label>
          <span style={{ fontSize: 12.5, color: 'var(--text-muted)' }}>
            كلمات مرور الحسابات تُصدَّر مشفرة فقط ولا تُخزَّن كنص صريح أبداً.
          </span>
        </div>
      </div>

      {/* Sync Conflicts */}
      {conflicts.length > 0 ? (
        <div className="panel">
          <div className="panel-header"><h2 className="panel-title">تعارضات المزامنة ({conflicts.length})</h2></div>
          <div className="panel-body">
            {conflicts.map((c) => (
              <div key={c.id} className="alert-box alert-warn" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
                <div>
                  تعارض في السجل <strong>{c.entity_type}</strong> (<span className="ltr">{c.entity_id}</span>)
                </div>
                <div style={{ display: 'flex', gap: 8 }}>
                  <button type="button" className="btn btn-sm btn-primary" onClick={() => dafterRepo.resolveConflict(c.id, 'keep_local')}>
                    اعتماد نسختي المحلية
                  </button>
                  <button type="button" className="btn btn-sm" onClick={() => dafterRepo.resolveConflict(c.id, 'keep_remote')}>
                    اعتماد نسخة السحابة
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      ) : null}

      {/* Activity Log */}
      <div className="panel">
        <div className="panel-header"><h2 className="panel-title">سجل النشاط والتغييرات ({snapshot.activityLogs.length})</h2></div>
        <div className="panel-body" style={{ padding: 0 }}>
          {snapshot.activityLogs.length === 0 ? (
            <EmptyState title="سجل النشاط فارغ" description="كل عملية إنشاء أو تعديل أو حذف تُوثق هنا تلقائياً بدون كلمات مرور." />
          ) : (
            <div className="table-wrap">
              <table>
                <thead>
                  <tr><th>الحدث</th><th>البيان</th><th>الكيان</th><th>التاريخ والوقت</th></tr>
                </thead>
                <tbody>
                  {snapshot.activityLogs.slice(0, 50).map((log) => (
                    <tr key={log.id}>
                      <td><span className="badge badge-neutral">{ACTION_LABELS[log.action] ?? log.action}</span></td>
                      <td>{log.summary}</td>
                      <td>{ENTITY_TYPE_LABELS[log.entity_type] ?? log.entity_type}</td>
                      <td className="num">{log.created_at.slice(0, 19).replace('T', ' ')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}

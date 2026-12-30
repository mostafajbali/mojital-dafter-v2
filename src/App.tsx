import React from 'react';
import {
  LayoutDashboard,
  KeyRound,
  ShoppingCart,
  Users,
  Truck,
  Wallet,
  BarChart3,
  ShieldCheck,
  Search,
  Bell,
  Menu,
  Wifi,
  WifiOff,
  RefreshCw,
  AlertTriangle,
  X,
  Sun,
  Moon,
  Clapperboard,
  Megaphone,
  Code2,
} from 'lucide-react';
import { AnimatePresence, motion, MotionConfig } from 'motion/react';
import type { DigitalAccount, StoreSnapshot, SyncConflict, SyncStatus } from './domain/types';
import { globalSearch } from './domain/search';
import { dafterRepo } from './data/repository';
import { getSupabaseClient, isSupabaseConfigured } from './data/supabaseClient';
import { enableMobilePush, getPushStatus } from './data/pushClient';
import { SplashScreen } from './ui/components/SplashScreen';
import { LoginScreen } from './ui/components/LoginScreen';
import { DashboardView } from './ui/views/DashboardView';
import { AccountsView } from './ui/views/AccountsView';
import { SalesView } from './ui/views/SalesView';
import { CustomersView } from './ui/views/CustomersView';
import { SuppliersView } from './ui/views/SuppliersView';
import { FinanceView } from './ui/views/FinanceView';
import { ReportsView } from './ui/views/ReportsView';
import { SettingsAndAuditView } from './ui/views/SettingsAndAuditView';
import { MediaProductionView } from './ui/views/MediaProductionView';
import { DigitalMarketingView } from './ui/views/DigitalMarketingView';
import { SoftwareServicesView } from './ui/views/SoftwareServicesView';

type RouteKey = 'dashboard' | 'accounts' | 'sales' | 'media' | 'marketing' | 'software' | 'customers' | 'suppliers' | 'finance' | 'reports' | 'settings';
type ThemeKey = 'obsidian-gold' | 'ledger-light';

const THEME_STORAGE_KEY = 'mojital_dafter_theme';

function loadInitialTheme(): ThemeKey {
  try {
    const saved = window.localStorage.getItem(THEME_STORAGE_KEY);
    return saved === 'ledger-light' ? 'ledger-light' : 'obsidian-gold';
  } catch {
    return 'obsidian-gold';
  }
}

const EMPTY_SNAPSHOT: StoreSnapshot = {
  suppliers: [],
  customers: [],
  accounts: [],
  accountHistory: [],
  purchases: [],
  sales: [],
  payments: [],
  expenses: [],
  invoices: [],
  notifications: [],
  activityLogs: [],
};

const SYNC_LABELS: Record<SyncStatus, { label: string; badge: string }> = {
  online: { label: 'متصل', badge: 'badge-success' },
  synced: { label: 'تمت المزامنة', badge: 'badge-success' },
  syncing: { label: 'جارٍ المزامنة...', badge: 'badge-info' },
  offline: { label: 'غير متصل (محلي)', badge: 'badge-warn' },
  conflict: { label: 'يوجد تعارض', badge: 'badge-danger' },
  error: { label: 'خطأ مزامنة', badge: 'badge-danger' },
};

export function App() {
  const [ready, setReady] = React.useState(false);
  const [authChecked, setAuthChecked] = React.useState(false);
  const [isAuthenticated, setIsAuthenticated] = React.useState(false);
  const [theme, setTheme] = React.useState<ThemeKey>(loadInitialTheme);
  const [route, setRoute] = React.useState<RouteKey>('dashboard');
  const [snapshot, setSnapshot] = React.useState<StoreSnapshot>(EMPTY_SNAPSHOT);
  const [conflicts, setConflicts] = React.useState<SyncConflict[]>([]);
  const [pendingOps, setPendingOps] = React.useState(0);
  const [syncStatus, setSyncStatus] = React.useState<SyncStatus>('online');

  const [sidebarOpen, setSidebarOpen] = React.useState(false);
  const [notifOpen, setNotifOpen] = React.useState(false);
  const [pushSubscribed, setPushSubscribed] = React.useState(false);
  const [pushActivating, setPushActivating] = React.useState(false);

  React.useEffect(() => {
    if (!notifOpen) return;
    getPushStatus().then((st) => setPushSubscribed(st.subscribed));
  }, [notifOpen]);
  const [searchQuery, setSearchQuery] = React.useState('');
  const [quickSaleModal, setQuickSaleModal] = React.useState(false);
  const [preselectedAcc, setPreselectedAcc] = React.useState<DigitalAccount | null>(null);
  const [selectedCustomerId, setSelectedCustomerId] = React.useState<string | null>(null);
  const [toast, setToast] = React.useState<{ msg: string; type: 'success' | 'error' } | null>(null);

  const searchInputRef = React.useRef<HTMLInputElement>(null);
  const toastTimerRef = React.useRef<number | null>(null);

  const showToast = React.useCallback((msg: string, type: 'success' | 'error' = 'success') => {
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    setToast({ msg, type });
    toastTimerRef.current = window.setTimeout(() => setToast(null), 3600);
  }, []);

  const refreshData = React.useCallback(async () => {
    const [snap, confs, outboxCount] = await Promise.all([
      dafterRepo.loadSnapshot(),
      dafterRepo.getConflicts(),
      dafterRepo.getPendingOutboxCount(),
    ]);
    setSnapshot(snap);
    setConflicts(confs);
    setPendingOps(outboxCount);
  }, []);

  React.useEffect(() => {
    let unsub = () => {};
    let unsubStatus = () => {};
    let unsubAuth: { unsubscribe: () => void } | null = null;
    const minSplash = new Promise((r) => setTimeout(r, 420));

    Promise.all([dafterRepo.init(), minSplash]).then(async () => {
      const client = getSupabaseClient();
      if (client) {
        const { data } = await client.auth.getSession();
        setIsAuthenticated(Boolean(data.session));
        const { data: sub } = client.auth.onAuthStateChange((event, session) => {
          setIsAuthenticated(Boolean(session));
          if (!session && event === 'SIGNED_OUT') {
            setSnapshot(EMPTY_SNAPSHOT);
          }
        });
        unsubAuth = sub.subscription;
      }
      setAuthChecked(true);
      await refreshData();
      unsub = dafterRepo.subscribe(() => void refreshData());
      unsubStatus = dafterRepo.subscribeSyncStatus((st) => setSyncStatus(st));
      setReady(true);
    });
    return () => {
      unsub();
      unsubStatus();
      unsubAuth?.unsubscribe();
    };
  }, [refreshData]);

  // Apply selected visual theme & sync browser theme-color meta tag
  React.useEffect(() => {
    document.documentElement.setAttribute('data-theme', theme);
    try {
      window.localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta) {
      meta.setAttribute('content', theme === 'ledger-light' ? '#0F172A' : '#071017');
    }
  }, [theme]);

  // Interactive mouse-tracking golden spotlight on KPI cards
  React.useEffect(() => {
    const onMove = (e: PointerEvent) => {
      const target = (e.target as HTMLElement | null)?.closest?.('.kpi-card') as HTMLElement | null;
      if (!target) return;
      const rect = target.getBoundingClientRect();
      target.style.setProperty('--mx', `${e.clientX - rect.left}px`);
      target.style.setProperty('--my', `${e.clientY - rect.top}px`);
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => window.removeEventListener('pointermove', onMove);
  }, []);

  // Handle deep-link from Push Notification (?openCustomer=<id>) and SW postMessage
  React.useEffect(() => {
    const applyDeepLink = (rawUrl: string) => {
      try {
        const parsed = new URL(rawUrl, window.location.origin);
        const custId = parsed.searchParams.get('openCustomer');
        if (custId) {
          setSelectedCustomerId(custId);
          setRoute('customers');
          if (window.location.search.includes('openCustomer=')) {
            window.history.replaceState({}, '', '/');
          }
        }
      } catch {
        // ignore malformed URL
      }
    };

    applyDeepLink(window.location.href);

    const onSwMessage = (event: MessageEvent) => {
      if (event.data?.type === 'OPEN_PUSH_TARGET' && typeof event.data.url === 'string') {
        applyDeepLink(event.data.url);
      }
    };
    navigator.serviceWorker?.addEventListener?.('message', onSwMessage);
    return () => navigator.serviceWorker?.removeEventListener?.('message', onSwMessage);
  }, []);

  // Global keyboard shortcut Ctrl+K for unified search & Escape to dismiss
  React.useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'Escape') {
        setSearchQuery('');
        setSidebarOpen(false);
        setNotifOpen(false);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const searchResults = React.useMemo(
    () => (searchQuery.trim() ? globalSearch(snapshot, searchQuery) : []),
    [snapshot, searchQuery]
  );

  const unreadCount = snapshot.notifications.filter((n) => !n.is_read).length;

  const navigate = (next: string) => {
    setRoute(next as RouteKey);
    setSidebarOpen(false);
    setSearchQuery('');
  };

  if (!ready || !authChecked) {
    return <SplashScreen />;
  }

  if (isSupabaseConfigured() && !isAuthenticated) {
    return (
      <LoginScreen
        onAuthenticated={() => {
          setIsAuthenticated(true);
          void dafterRepo.syncNow();
        }}
        onContinueOffline={() => undefined}
      />
    );
  }

  const syncMeta = SYNC_LABELS[syncStatus];

  return (
    <MotionConfig reducedMotion="user">
    <div className="app-shell">
      {/* Mobile Sidebar Backdrop */}
      {sidebarOpen ? (
        <div
          className="sidebar-backdrop"
          aria-hidden="true"
          onClick={() => setSidebarOpen(false)}
        />
      ) : null}

      {/* Grouped RTL Sidebar */}
      <aside className={`sidebar ${sidebarOpen ? 'open' : ''}`} aria-label="القائمة الرئيسية">
        <div className="sidebar-brand">
          <img src="/brand/mojital-logo-badge.jpg" alt="شعار موجيتال" className="brand-avatar" />
          <div>
            <div className="brand-title">MOJITAL DAFTER</div>
            <div className="brand-sub">موجيتال للخدمات الرقمية</div>
          </div>
          <button
            type="button"
            className="btn btn-icon mobile-sidebar-close"
            aria-label="إغلاق القائمة"
            onClick={() => setSidebarOpen(false)}
          >
            <X size={16} />
          </button>
        </div>

        <nav className="sidebar-nav">
          {(
            [
              {
                group: 'الإدارة',
                items: [
                  { key: 'dashboard' as RouteKey, label: 'لوحة التحكم', Icon: LayoutDashboard },
                  { key: 'reports' as RouteKey, label: 'التقارير', Icon: BarChart3 },
                  { key: 'settings' as RouteKey, label: 'الأمان والنشاط والنسخ', Icon: ShieldCheck },
                ],
              },
              {
                group: 'أقسام خدمات موجيتال',
                items: [
                  { key: 'media' as RouteKey, label: 'التصوير والمونتاج', Icon: Clapperboard },
                  { key: 'marketing' as RouteKey, label: 'التسويق الرقمي', Icon: Megaphone },
                  { key: 'software' as RouteKey, label: 'الخدمات البرمجية', Icon: Code2 },
                ],
              },
              {
                group: 'الاشتراكات',
                items: [
                  { key: 'accounts' as RouteKey, label: 'الحسابات والاشتراكات', Icon: KeyRound },
                  { key: 'sales' as RouteKey, label: 'المبيعات والتسليم', Icon: ShoppingCart },
                  { key: 'suppliers' as RouteKey, label: 'الموردون والمشتريات', Icon: Truck },
                ],
              },
              {
                group: 'المالية والعملاء',
                items: [
                  { key: 'finance' as RouteKey, label: 'الرصيد، الديون، المصروفات', Icon: Wallet },
                  { key: 'customers' as RouteKey, label: 'سجل العملاء', Icon: Users },
                ],
              },
            ]
          ).map(({ group, items }) => (
            <div key={group}>
              <div className="nav-group-label">{group}</div>
              {items.map(({ key, label, Icon }) => {
                const isActive = route === key;
                return (
                  <button
                    key={key}
                    type="button"
                    className={`nav-item ${isActive ? 'active' : ''}`}
                    onClick={() => navigate(key)}
                  >
                    {isActive ? (
                      <motion.span
                        layoutId="sidebar-active-pill"
                        className="nav-active-pill"
                        transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                      />
                    ) : null}
                    <Icon size={17} /> {label}
                  </button>
                );
              })}
            </div>
          ))}
        </nav>

        <div className="sidebar-footer">
          المالك: مدير النظام • العملة الأساسية: ILS
        </div>
      </aside>

      {/* Main Content */}
      <div className="main-area">
        <header className="topbar">
          <button
            type="button"
            className="btn btn-icon mobile-menu-btn"
            aria-label="فتح القائمة"
            onClick={() => setSidebarOpen((v) => !v)}
          >
            <Menu size={18} />
          </button>

          {/* Unified Global Search */}
          <div className="search-box">
            <Search size={16} className="search-icon" />
            <input
              ref={searchInputRef}
              className="search-input"
              type="search"
              placeholder="بحث شامل في العملاء، الحسابات، المبيعات، الموردين، الديون... (Ctrl+K)"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
            />
            {searchQuery.trim() ? (
              <div className="search-dropdown" role="listbox" aria-label="نتائج البحث الشامل">
                {searchResults.length === 0 ? (
                  <div style={{ padding: 14, color: 'var(--text-muted)', textAlign: 'center' }}>
                    لا توجد نتائج مطابقة لـ "{searchQuery}"
                  </div>
                ) : (
                  searchResults.map((item) => (
                    <button
                      key={`${item.entityType}-${item.id}`}
                      type="button"
                      className="search-result"
                      onClick={() => {
                        if (item.customerId) {
                          setSelectedCustomerId(item.customerId);
                          navigate('customers');
                        } else {
                          navigate(item.route);
                        }
                      }}
                    >
                      <div style={{ textAlign: 'right', minWidth: 0 }}>
                        <div style={{ fontWeight: 700, fontSize: 13.5 }}>{item.title}</div>
                        {item.customerPhone ? (
                          <div className="ltr" style={{ fontSize: 12, color: 'var(--gold-light)', marginTop: 2 }}>
                            {item.customerPhone}
                          </div>
                        ) : null}
                        <div style={{ fontSize: 12, color: 'var(--text-muted)', marginTop: 2 }}>{item.subtitle}</div>
                      </div>
                      <span className="badge badge-neutral" style={{ flexShrink: 0 }}>{item.badge}</span>
                    </button>
                  ))
                )}
              </div>
            ) : null}
          </div>

          <div className="topbar-actions">
            {/* Theme / Style Switcher (Obsidian-Gold <-> Classic Light Ledger) */}
            <button
              type="button"
              className="btn btn-sm"
              aria-label="تغيير مظهر وألوان المتصفح"
              title={theme === 'obsidian-gold' ? 'التبديل إلى النسخة الكلاسيكية النهارية' : 'التبديل إلى مظهر موجيتال الذهبي الداكن'}
              onClick={() => setTheme((t) => (t === 'obsidian-gold' ? 'ledger-light' : 'obsidian-gold'))}
            >
              {theme === 'obsidian-gold' ? <Sun size={14} /> : <Moon size={14} />}
              {theme === 'obsidian-gold' ? 'الكلاسيكي' : 'الذهبي'}
            </button>

            {/* Sync Status Pill */}
            <span className={`badge ${syncMeta.badge}`} title={pendingOps > 0 ? `عمليات معلقة للمزامنة: ${pendingOps}` : undefined}>
              {syncStatus === 'offline' ? (
                <WifiOff size={13} />
              ) : syncStatus === 'syncing' ? (
                <RefreshCw size={13} />
              ) : syncStatus === 'conflict' || syncStatus === 'error' ? (
                <AlertTriangle size={13} />
              ) : (
                <Wifi size={13} />
              )}
              {syncMeta.label}
              {pendingOps > 0 ? ` (${pendingOps})` : ''}
            </span>

            {/* Notification Center Button */}
            <button
              type="button"
              className="btn btn-icon"
              aria-label="مركز التنبيهات"
              onClick={() => setNotifOpen(true)}
            >
              <Bell size={17} />
              {unreadCount > 0 ? <span className="notif-dot">{unreadCount}</span> : null}
            </button>
          </div>
        </header>

        <main className="page-content">
          <AnimatePresence mode="wait">
          <motion.div
            key={route}
            initial={{ opacity: 0, y: 12 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: -8 }}
            transition={{ duration: 0.22, ease: [0.22, 1, 0.36, 1] }}
          >
          {route === 'dashboard' ? (
            <DashboardView
              snapshot={snapshot}
              onNavigate={navigate}
              onOpenCustomer={(custId) => {
                setSelectedCustomerId(custId);
                navigate('customers');
              }}
              onNotify={showToast}
            />
          ) : null}

          {route === 'accounts' ? (
            <AccountsView
              snapshot={snapshot}
              onNotify={showToast}
              onSellFromAccount={(acc) => {
                setPreselectedAcc(acc);
                setRoute('sales');
                setQuickSaleModal(true);
              }}
            />
          ) : null}

          {route === 'sales' ? (
            <SalesView
              snapshot={snapshot}
              onNotify={showToast}
              preselectedAccount={preselectedAcc}
              openCreateModal={quickSaleModal}
              onOpenCreateModal={() => {
                setPreselectedAcc(null);
                setQuickSaleModal(true);
              }}
              onCloseCreateModal={() => {
                setQuickSaleModal(false);
                setPreselectedAcc(null);
              }}
            />
          ) : null}

          {route === 'media' ? <MediaProductionView snapshot={snapshot} onNotify={showToast} /> : null}
          {route === 'marketing' ? <DigitalMarketingView snapshot={snapshot} onNotify={showToast} /> : null}
          {route === 'software' ? <SoftwareServicesView snapshot={snapshot} onNotify={showToast} /> : null}
          {route === 'customers' ? (
            <CustomersView
              snapshot={snapshot}
              onNotify={showToast}
              initialSelectedCustomerId={selectedCustomerId}
              onConsumeInitialSelection={() => setSelectedCustomerId(null)}
            />
          ) : null}
          {route === 'suppliers' ? <SuppliersView snapshot={snapshot} onNotify={showToast} /> : null}
          {route === 'finance' ? <FinanceView snapshot={snapshot} onNotify={showToast} /> : null}
          {route === 'reports' ? <ReportsView snapshot={snapshot} onNotify={showToast} /> : null}
          {route === 'settings' ? (
            <SettingsAndAuditView snapshot={snapshot} conflicts={conflicts} onNotify={showToast} />
          ) : null}
          </motion.div>
          </AnimatePresence>
        </main>
      </div>

      {/* Mobile Bottom Quick Bar */}
      <nav className="mobile-bottom-bar" aria-label="تنقل سريع للهاتف">
        <button type="button" className={route === 'dashboard' ? 'active' : ''} onClick={() => navigate('dashboard')}>
          <LayoutDashboard size={18} /> الرئيسية
        </button>
        <button type="button" className={route === 'accounts' ? 'active' : ''} onClick={() => navigate('accounts')}>
          <KeyRound size={18} /> الاشتراكات
        </button>
        <button type="button" className={route === 'customers' ? 'active' : ''} onClick={() => navigate('customers')}>
          <Users size={18} /> العملاء
        </button>
        <button type="button" className={route === 'finance' ? 'active' : ''} onClick={() => navigate('finance')}>
          <Wallet size={18} /> المالية
        </button>
      </nav>

      {/* Notification Center Drawer */}
      {notifOpen ? (
        <div className="modal-backdrop" style={{ justifyContent: 'flex-end', padding: 0 }} onClick={() => setNotifOpen(false)}>
          <div className="drawer-panel" onClick={(e) => e.stopPropagation()} role="dialog" aria-label="مركز التنبيهات">
            <div className="modal-header">
              <h3 className="panel-title">مركز التنبيهات ({unreadCount} غير مقروء)</h3>
              <div style={{ display: 'flex', gap: 6 }}>
                {unreadCount > 0 ? (
                  <button type="button" className="btn btn-sm" onClick={() => void dafterRepo.markAllNotificationsRead()}>
                    تحديد الكل كمقروء
                  </button>
                ) : null}
                <button type="button" className="btn btn-icon" onClick={() => setNotifOpen(false)} aria-label="إغلاق">
                  <X size={16} />
                </button>
              </div>
            </div>
            <div className="modal-body" style={{ display: 'flex', flexDirection: 'column', gap: 10 }}>
              {!pushSubscribed && isAuthenticated ? (
                <div
                  style={{
                    padding: 12,
                    borderRadius: 10,
                    border: '1px solid rgba(224, 168, 46, 0.35)',
                    background: 'rgba(224, 168, 46, 0.08)',
                    display: 'flex',
                    alignItems: 'center',
                    justifyContent: 'space-between',
                    gap: 10,
                    flexWrap: 'wrap',
                  }}
                >
                  <span style={{ fontSize: 12.5 }}>
                    فعّل إشعارات الموبايل ليصلك تنبيه قبل انتهاء أي اشتراك بـ 3 أيام حتى والتطبيق مغلق.
                  </span>
                  <button
                    type="button"
                    className="btn btn-primary btn-sm"
                    disabled={pushActivating}
                    onClick={async () => {
                      setPushActivating(true);
                      try {
                        const res = await enableMobilePush();
                        showToast(res.message, res.ok ? 'success' : 'error');
                        if (res.ok) setPushSubscribed(true);
                      } finally {
                        setPushActivating(false);
                      }
                    }}
                  >
                    <Bell size={13} /> {pushActivating ? 'جارٍ التفعيل...' : 'تفعيل إشعارات الموبايل'}
                  </button>
                </div>
              ) : null}
              {snapshot.notifications.length === 0 ? (
                <div style={{ color: 'var(--text-muted)', textAlign: 'center', padding: 24 }}>
                  لا توجد تنبيهات حالياً.
                </div>
              ) : (
                snapshot.notifications.map((n) => (
                  <div
                    key={n.id}
                    style={{
                      padding: 12,
                      borderRadius: 10,
                      border: n.is_read
                        ? '1px solid var(--border-color)'
                        : '1px solid rgba(224, 168, 46, 0.55)',
                      borderInlineStart: n.is_read
                        ? '4px solid var(--border-strong)'
                        : '4px solid var(--gold-main)',
                      background: n.is_read
                        ? 'var(--bg-card)'
                        : 'rgba(224, 168, 46, 0.14)',
                      opacity: n.is_read ? 0.65 : 1,
                      cursor: 'pointer',
                      transition: 'opacity 0.2s ease, background-color 0.2s ease, border-color 0.2s ease',
                    }}
                    onClick={async () => {
                      await dafterRepo.markNotificationRead(n.id);
                      setNotifOpen(false);
                      if (n.entity_type === 'customer') {
                        setSelectedCustomerId(n.entity_id);
                        navigate('customers');
                      } else if (n.entity_type === 'account') {
                        navigate('accounts');
                      } else if (n.entity_type === 'sale') {
                        navigate('sales');
                      } else if (n.entity_type === 'purchase' || n.entity_type === 'supplier') {
                        navigate('suppliers');
                      } else {
                        navigate('finance');
                      }
                    }}
                  >
                    <div style={{ display: 'flex', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
                      <div style={{ fontWeight: n.is_read ? 500 : 700, fontSize: 13.5 }}>{n.title}</div>
                      <span className={`badge ${n.is_read ? 'badge-neutral' : 'badge-warn'}`} style={{ flexShrink: 0 }}>
                        {n.is_read ? 'تمت القراءة ✓' : 'جديد'}
                      </span>
                    </div>
                    <div style={{ fontSize: 12.5, color: 'var(--text-secondary)', marginTop: 4 }}>{n.body}</div>
                    <div className="num" style={{ fontSize: 11, color: 'var(--text-muted)', marginTop: 6 }}>
                      {n.created_at.slice(0, 16).replace('T', ' ')}
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      ) : null}

      {toast ? (
        <div className={`toast ${toast.type}`} role="status" aria-live="polite">
          {toast.msg}
        </div>
      ) : null}
    </div>
    </MotionConfig>
  );
}

import {lazy, Suspense, useEffect, useState} from 'react';
import {motion, useReducedMotion} from 'framer-motion';
import {ShieldAlert, LogOut} from 'lucide-react';
import {Navbar, type PublicRoute} from './components/Navbar';
import {Footer} from './components/Footer';
import {OfflineIndicator} from './components/OfflineIndicator';
import type {AuthUser} from './lib/api';
import {getSupabaseClient} from './lib/supabase';
import {endSupportSession, getMyAuthContext, signOutUser} from './lib/supabaseApi';

const LoginPage = lazy(() => import('./pages/LoginPage').then((m) => ({default: m.LoginPage})));
const LegalPage = lazy(() => import('./pages/LegalPage').then((m) => ({default: m.LegalPage})));
const OwnerDashboard = lazy(() =>
  import('./pages/OwnerDashboard').then((m) => ({default: m.OwnerDashboard})),
);
const TeacherWorkspace = lazy(() =>
  import('./pages/TeacherWorkspace').then((m) => ({default: m.TeacherWorkspace})),
);
const PortalDashboard = lazy(() =>
  import('./pages/PortalDashboard').then((m) => ({default: m.PortalDashboard})),
);

function RouteLoadingFallback() {
  return (
    <div dir="rtl" className="flex min-h-[60vh] items-center justify-center p-6">
      <div className="rounded-2xl bg-white px-6 py-4 text-sm font-bold text-[#073D32] shadow-xs">
        جارٍ تحميل فصلاوي...
      </div>
    </div>
  );
}

function getRouteFromLocation(): PublicRoute {
  const hashClean = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  const pathClean = window.location.pathname.replace(/^\/Faslawy-\/?/, '/').replace(/^\/+/, '');
  const candidate = hashClean || pathClean;
  if (candidate === 'login') return 'login';
  if (candidate === 'privacy') return 'privacy';
  if (candidate === 'terms') return 'terms';
  return 'login';
}

export default function App() {
  const [route, setRoute] = useState<PublicRoute>(() => getRouteFromLocation());
  const [user, setUser] = useState<AuthUser | null>(null);
  const [hydrating, setHydrating] = useState(true);

  useEffect(() => {
    let active = true;
    const sb = getSupabaseClient();

    const hydrate = async () => {
      try {
        const ctx = await getMyAuthContext();
        if (active) setUser(ctx);
      } catch {
        if (active) setUser(null);
      } finally {
        if (active) setHydrating(false);
      }
    };

    void hydrate();

    const {
      data: {subscription},
    } = sb.auth.onAuthStateChange((event) => {
      if (!active) return;
      if (event === 'SIGNED_OUT') {
        setUser(null);
      } else if (event === 'TOKEN_REFRESHED') {
        void getMyAuthContext()
          .then((ctx) => {
            if (active && ctx) setUser(ctx);
          })
          .catch(() => {
            // keep current session state on transient offline refresh failure
          });
      }
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  useEffect(() => {
    const syncRoute = () => {
      setRoute(getRouteFromLocation());
    };
    window.addEventListener('hashchange', syncRoute);
    window.addEventListener('popstate', syncRoute);
    return () => {
      window.removeEventListener('hashchange', syncRoute);
      window.removeEventListener('popstate', syncRoute);
    };
  }, []);

  const handleNavigate = (nextRoute: PublicRoute, sectionId?: string) => {
    const targetHash = `#/${nextRoute}`;
    if (window.location.hash !== targetHash) {
      window.history.pushState({}, '', targetHash);
    }
    setRoute(nextRoute);

    if (sectionId) {
      window.setTimeout(() => {
        const el = document.getElementById(sectionId);
        el?.scrollIntoView({behavior: 'smooth'});
      }, 60);
    } else {
      window.scrollTo({top: 0, behavior: 'smooth'});
    }
  };

  const reduceMotion = useReducedMotion();

  const handleLogout = async () => {
    try {
      await signOutUser();
    } catch {
      // ignore
    }
    setUser(null);
    handleNavigate('login');
  };

  const handleEndSupportSession = async () => {
    try {
      await endSupportSession();
      const refreshed = await getMyAuthContext();
      if (refreshed) {
        setUser(refreshed);
      } else if (user) {
        setUser({...user, teacherId: null, memberRole: null, permissions: {}, supportSession: null});
      }
    } catch {
      // ignore
    }
  };

  if (hydrating) {
    return (
      <div dir="rtl" className="flex min-h-screen items-center justify-center bg-[#F5F8F6]">
        <div className="rounded-2xl bg-white px-6 py-4 text-sm font-bold text-[#073D32] shadow-xs">
          جارٍ تحميل فصلاوي...
        </div>
      </div>
    );
  }

  // Authenticated Role Routing
  if (user) {
    if (user.role === 'super_admin' && user.supportSession?.active) {
      return (
        <div dir="rtl">
          <div className="sticky top-0 z-50 flex flex-wrap items-center justify-between gap-2 bg-[#D4A63A] px-4 py-2 text-xs font-extrabold text-[#073D32]">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-4 w-4 shrink-0" />
              <span>
                وضع الدعم الفني المؤقت — مساحة: {user.supportSession.centerName} (السبب:{' '}
                {user.supportSession.reason})
              </span>
            </div>
            <button
              type="button"
              onClick={handleEndSupportSession}
              className="inline-flex min-h-[32px] cursor-pointer items-center gap-1 rounded-lg bg-[#073D32] px-3 text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              <span>إنهاء جلسة الدعم والعودة للوحة المالك</span>
            </button>
          </div>
          <Suspense fallback={<RouteLoadingFallback />}>
            <TeacherWorkspace user={user} onLogout={handleLogout} />
          </Suspense>
          <OfflineIndicator />
        </div>
      );
    }

    if (user.role === 'super_admin') {
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <OwnerDashboard
            user={user}
            onLogout={handleLogout}
            onStartSupportSession={(nextUser) => setUser(nextUser)}
          />
          <OfflineIndicator />
        </Suspense>
      );
    }

    if (user.role === 'teacher_admin' || user.role === 'assistant') {
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <TeacherWorkspace user={user} onLogout={handleLogout} />
          <OfflineIndicator />
        </Suspense>
      );
    }

    if (user.role === 'guardian') {
      return (
        <Suspense fallback={<RouteLoadingFallback />}>
          <PortalDashboard user={user} onLogout={handleLogout} />
          <OfflineIndicator />
        </Suspense>
      );
    }
  }

  // Unauthenticated Public Routes
  return (
    <div dir="rtl" className="flex min-h-screen flex-col bg-[#F5F8F6] text-[#1B2E28]">
      <Navbar currentRoute={route} onNavigate={handleNavigate} />

      <div className="flex-1">
        <Suspense fallback={<RouteLoadingFallback />}>
          <motion.div initial={reduceMotion ? false : {opacity: 0, y: 8}} animate={{opacity: 1, y: 0}} transition={{duration: reduceMotion ? 0 : 0.2}} className="min-h-full">
          {route === 'login' && (
            <LoginPage
              onNavigate={handleNavigate}
              onAuthenticated={(authUser) => setUser(authUser)}
            />
          )}
          {route === 'privacy' && <LegalPage mode="privacy" onNavigate={handleNavigate} />}
          {route === 'terms' && <LegalPage mode="terms" onNavigate={handleNavigate} />}
          </motion.div>
        </Suspense>
      </div>

      <Footer onNavigate={handleNavigate} />
      <OfflineIndicator />
    </div>
  );
}

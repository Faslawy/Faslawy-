import {useEffect, useState, type FormEvent} from 'react';
import {Eye, EyeOff, Lock, Mail, User, Phone, KeyRound, ArrowRight, ShieldAlert} from 'lucide-react';
import {BrandLogo} from '../components/BrandLogo';
import {ApiError, type AuthUser} from '../lib/api';
import {
  getNeedsOwnerSetup,
  redeemGuardianInvite,
  setupOwnerAccount,
  signInWithEmail,
} from '../lib/supabaseApi';
import type {PublicRoute} from '../components/Navbar';

interface LoginPageProps {
  onNavigate: (route: PublicRoute) => void;
  onAuthenticated: (user: AuthUser) => void;
}

type AuthTab = 'login' | 'invite';

export function LoginPage({onNavigate, onAuthenticated}: LoginPageProps) {
  const [checkingSetup, setCheckingSetup] = useState(true);
  const [needsOwnerSetup, setNeedsOwnerSetup] = useState(false);
  const [tab, setTab] = useState<AuthTab>('login');

  // Shared form fields
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [displayName, setDisplayName] = useState('');
  const [phone, setPhone] = useState('');
  const [inviteCode, setInviteCode] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    getNeedsOwnerSetup()
      .then((needed) => {
        if (active) setNeedsOwnerSetup(needed);
      })
      .catch(() => {
        // ignore
      })
      .finally(() => {
        if (active) setCheckingSetup(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleLogin = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!email.trim() || !password) {
      setErrorMsg('يرجى إدخال البريد الإلكتروني وكلمة المرور.');
      return;
    }
    setSubmitting(true);
    try {
      const authUser = await signInWithEmail(email.trim(), password);
      onAuthenticated(authUser);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'تعذر تسجيل الدخول.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleOwnerSetup = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (displayName.trim().length < 2 || !email.includes('@') || password.length < 8) {
      setErrorMsg('يرجى إدخال الاسم والبريد الإلكتروني وكلمة مرور لا تقل عن 8 أحرف.');
      return;
    }
    setSubmitting(true);
    try {
      const authUser = await setupOwnerAccount({
        displayName: displayName.trim(),
        email: email.trim(),
        password,
        phone: phone.trim() || undefined,
      });
      onAuthenticated(authUser);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'تعذر إنشاء حساب المالك.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRedeemInvite = async (e: FormEvent) => {
    e.preventDefault();
    setErrorMsg(null);
    if (!inviteCode.trim() || !email.includes('@') || password.length < 8) {
      setErrorMsg('يرجى إدخال رمز الدعوة والبريد الإلكتروني وكلمة مرور (8 أحرف على الأقل).');
      return;
    }
    setSubmitting(true);
    try {
      const authUser = await redeemGuardianInvite({
        inviteCode: inviteCode.trim(),
        email: email.trim(),
        password,
        displayName: displayName.trim() || undefined,
        phone: phone.trim() || undefined,
      });
      onAuthenticated(authUser);
    } catch (err) {
      setErrorMsg(err instanceof ApiError ? err.message : 'تعذر تفعيل الدعوة.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <main className="flex min-h-[calc(100vh-140px)] items-center justify-center px-4 py-10 sm:px-6">
      <div className="w-full max-w-md">
        <div className="liquid-glass rounded-3xl p-6 sm:p-8">
          <div className="text-center">
            <div className="inline-flex justify-center">
              <BrandLogo />
            </div>
            <h1 className="mt-4 text-2xl font-extrabold text-[#073D32]">
              {needsOwnerSetup
                ? 'إعداد حساب مالك المنصة الأول'
                : tab === 'login'
                  ? 'تسجيل الدخول إلى فصلاوي'
                  : 'تفعيل بوابة الطالب وولي الأمر'}
            </h1>
            <p className="mt-1.5 text-sm text-[#64736D]">
              {needsOwnerSetup
                ? 'خطوة تأسيسية لمرة واحدة لإنشاء حساب المالك وإدارة الباقات والمدرسين.'
                : tab === 'login'
                  ? 'يتم توجيهك تلقائيًا للوحة المالك أو المعلم أو المساعد أو ولي الأمر حسب صلاحيتك.'
                  : 'أدخل رمز الدعوة المؤقت الذي أرسله المعلم لربط حسابك بالطالب.'}
            </p>
          </div>

          {checkingSetup ? (
            <div className="mt-8 space-y-3" aria-label="جارٍ التحقق">
              <div className="h-11 animate-pulse rounded-xl bg-[#073D32]/10" />
              <div className="h-11 animate-pulse rounded-xl bg-[#073D32]/10" />
              <div className="h-11 animate-pulse rounded-xl bg-[#073D32]/15" />
            </div>
          ) : needsOwnerSetup ? (
            <form onSubmit={handleOwnerSetup} className="mt-6 space-y-4" noValidate>
              <div>
                <label htmlFor="owner-name" className="mb-1.5 block text-sm font-bold text-[#1B2E28]">
                  اسم مالك المنصة
                </label>
                <div className="relative">
                  <User className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                  <input
                    id="owner-name"
                    type="text"
                    value={displayName}
                    onChange={(e) => setDisplayName(e.target.value)}
                    placeholder="مثال: عزت البنا"
                    className="min-h-[46px] w-full rounded-xl border border-[#073D32]/15 bg-white pr-10 pl-4 text-sm focus:border-[#075B45] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="owner-email" className="mb-1.5 block text-sm font-bold text-[#1B2E28]">
                  البريد الإلكتروني
                </label>
                <div className="relative">
                  <Mail className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                  <input
                    id="owner-email"
                    type="email"
                    dir="ltr"
                    value={email}
                    onChange={(e) => setEmail(e.target.value)}
                    placeholder="owner@faslawy.app"
                    className="min-h-[46px] w-full rounded-xl border border-[#073D32]/15 bg-white pr-10 pl-4 text-left text-sm focus:border-[#075B45] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="owner-phone" className="mb-1.5 block text-sm font-bold text-[#1B2E28]">
                  رقم الهاتف (اختياري)
                </label>
                <div className="relative">
                  <Phone className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                  <input
                    id="owner-phone"
                    type="tel"
                    dir="ltr"
                    value={phone}
                    onChange={(e) => setPhone(e.target.value)}
                    placeholder="01000000000"
                    className="min-h-[46px] w-full rounded-xl border border-[#073D32]/15 bg-white pr-10 pl-4 text-left text-sm focus:border-[#075B45] focus:outline-none"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="owner-pass" className="mb-1.5 block text-sm font-bold text-[#1B2E28]">
                  كلمة المرور (8 أحرف على الأقل)
                </label>
                <div className="relative">
                  <Lock className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                  <input
                    id="owner-pass"
                    type={showPassword ? 'text' : 'password'}
                    dir="ltr"
                    value={password}
                    onChange={(e) => setPassword(e.target.value)}
                    placeholder="••••••••"
                    className="min-h-[46px] w-full rounded-xl border border-[#073D32]/15 bg-white pr-10 pl-11 text-left text-sm focus:border-[#075B45] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={() => setShowPassword((p) => !p)}
                    className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-[#64736D] hover:bg-[#EAF4EF]"
                    aria-label={showPassword ? 'إخفاء' : 'إظهار'}
                  >
                    {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                  </button>
                </div>
              </div>

              {errorMsg && (
                <div role="alert" className="flex items-start gap-2 rounded-xl border border-[#B94B4B]/30 bg-[#B94B4B]/10 p-3 text-xs text-[#B94B4B]">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                  <span>{errorMsg}</span>
                </div>
              )}

              <button
                type="submit"
                disabled={submitting}
                className="min-h-[48px] w-full cursor-pointer rounded-xl bg-gradient-to-l from-[#075B45] to-[#073D32] py-3 text-sm font-bold text-white shadow-sm disabled:opacity-60"
              >
                {submitting ? 'جارٍ التأسيس...' : 'إنشاء حساب المالك والدخول'}
              </button>
            </form>
          ) : (
            <>
              {/* Switcher between Login and Invite Redemption */}
              <div className="mt-5 grid grid-cols-2 gap-1 rounded-xl bg-[#EAF4EF] p-1">
                <button
                  type="button"
                  onClick={() => {
                    setTab('login');
                    setErrorMsg(null);
                  }}
                  className={`min-h-[40px] cursor-pointer rounded-lg text-xs font-bold transition-colors ${
                    tab === 'login' ? 'bg-white text-[#073D32] shadow-xs' : 'text-[#64736D]'
                  }`}
                >
                  تسجيل الدخول
                </button>
                <button
                  type="button"
                  onClick={() => {
                    setTab('invite');
                    setErrorMsg(null);
                  }}
                  className={`min-h-[40px] cursor-pointer rounded-lg text-xs font-bold transition-colors ${
                    tab === 'invite' ? 'bg-white text-[#073D32] shadow-xs' : 'text-[#64736D]'
                  }`}
                >
                  تفعيل دعوة ولي أمر
                </button>
              </div>

              {tab === 'login' ? (
                <form onSubmit={handleLogin} className="mt-5 space-y-4" noValidate>
                  <div>
                    <label htmlFor="login-email" className="mb-1.5 block text-sm font-bold text-[#1B2E28]">
                      البريد الإلكتروني
                    </label>
                    <div className="relative">
                      <Mail className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                      <input
                        id="login-email"
                        type="email"
                        dir="ltr"
                        autoComplete="username"
                        value={email}
                        onChange={(e) => setEmail(e.target.value)}
                        placeholder="name@example.com"
                        className="min-h-[46px] w-full rounded-xl border border-[#073D32]/15 bg-white pr-10 pl-4 text-left text-sm focus:border-[#075B45] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="login-pass" className="mb-1.5 block text-sm font-bold text-[#1B2E28]">
                      كلمة المرور
                    </label>
                    <div className="relative">
                      <Lock className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                      <input
                        id="login-pass"
                        type={showPassword ? 'text' : 'password'}
                        dir="ltr"
                        autoComplete="current-password"
                        value={password}
                        onChange={(e) => setPassword(e.target.value)}
                        placeholder="••••••••"
                        className="min-h-[46px] w-full rounded-xl border border-[#073D32]/15 bg-white pr-10 pl-11 text-left text-sm focus:border-[#075B45] focus:outline-none"
                      />
                      <button
                        type="button"
                        onClick={() => setShowPassword((p) => !p)}
                        className="absolute left-2 top-1/2 flex h-9 w-9 -translate-y-1/2 cursor-pointer items-center justify-center rounded-lg text-[#64736D] hover:bg-[#EAF4EF]"
                        aria-label={showPassword ? 'إخفاء' : 'إظهار'}
                      >
                        {showPassword ? <EyeOff className="h-4 w-4" /> : <Eye className="h-4 w-4" />}
                      </button>
                    </div>
                  </div>

                  {errorMsg && (
                    <div role="alert" className="flex items-start gap-2 rounded-xl border border-[#B94B4B]/30 bg-[#B94B4B]/10 p-3 text-xs text-[#B94B4B]">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[48px] w-full cursor-pointer rounded-xl bg-gradient-to-l from-[#075B45] to-[#073D32] py-3 text-sm font-bold text-white shadow-sm disabled:opacity-60"
                  >
                    {submitting ? 'جارٍ التحقق...' : 'دخول إلى الحساب'}
                  </button>
                </form>
              ) : (
                <form onSubmit={handleRedeemInvite} className="mt-5 space-y-3.5" noValidate>
                  <div>
                    <label htmlFor="invite-code" className="mb-1 block text-xs font-bold text-[#1B2E28]">
                      رمز الدعوة لمرة واحدة
                    </label>
                    <div className="relative">
                      <KeyRound className="pointer-events-none absolute right-3.5 top-1/2 h-4 w-4 -translate-y-1/2 text-[#64736D]" />
                      <input
                        id="invite-code"
                        type="text"
                        dir="ltr"
                        value={inviteCode}
                        onChange={(e) => setInviteCode(e.target.value.toUpperCase())}
                        placeholder="A1B2C3D4E5"
                        className="min-h-[44px] w-full rounded-xl border border-[#073D32]/15 bg-white pr-10 pl-4 text-left text-sm font-bold tracking-wider focus:border-[#075B45] focus:outline-none"
                      />
                    </div>
                  </div>

                  <div>
                    <label htmlFor="guardian-name" className="mb-1 block text-xs font-bold text-[#1B2E28]">
                      اسم ولي الأمر / الطالب
                    </label>
                    <input
                      id="guardian-name"
                      type="text"
                      value={displayName}
                      onChange={(e) => setDisplayName(e.target.value)}
                      placeholder="يُطلب عند إنشاء حساب جديد"
                      className="min-h-[44px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3.5 text-sm focus:border-[#075B45] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="guardian-email" className="mb-1 block text-xs font-bold text-[#1B2E28]">
                      البريد الإلكتروني
                    </label>
                    <input
                      id="guardian-email"
                      type="email"
                      dir="ltr"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="parent@example.com"
                      className="min-h-[44px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3.5 text-left text-sm focus:border-[#075B45] focus:outline-none"
                    />
                  </div>

                  <div>
                    <label htmlFor="guardian-pass" className="mb-1 block text-xs font-bold text-[#1B2E28]">
                      كلمة المرور (8 أحرف على الأقل)
                    </label>
                    <input
                      id="guardian-pass"
                      type={showPassword ? 'text' : 'password'}
                      dir="ltr"
                      value={password}
                      onChange={(e) => setPassword(e.target.value)}
                      placeholder="••••••••"
                      className="min-h-[44px] w-full rounded-xl border border-[#073D32]/15 bg-white px-3.5 text-left text-sm focus:border-[#075B45] focus:outline-none"
                    />
                  </div>

                  {errorMsg && (
                    <div role="alert" className="flex items-start gap-2 rounded-xl border border-[#B94B4B]/30 bg-[#B94B4B]/10 p-3 text-xs text-[#B94B4B]">
                      <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
                      <span>{errorMsg}</span>
                    </div>
                  )}

                  <button
                    type="submit"
                    disabled={submitting}
                    className="min-h-[46px] w-full cursor-pointer rounded-xl bg-gradient-to-l from-[#075B45] to-[#073D32] py-2.5 text-sm font-bold text-white shadow-sm disabled:opacity-60"
                  >
                    {submitting ? 'جارٍ التفعيل...' : 'تفعيل الدعوة والدخول'}
                  </button>
                </form>
              )}
            </>
          )}

          <div className="mt-6 border-t border-[#073D32]/10 pt-4 text-center">
            <button
              type="button"
              onClick={() => onNavigate('landing')}
              className="inline-flex cursor-pointer items-center gap-1.5 text-xs font-bold text-[#075B45] hover:underline"
            >
              <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
              <span>العودة إلى الصفحة الرئيسية</span>
            </button>
          </div>
        </div>
      </div>
    </main>
  );
}

import {useState} from 'react';
import {Menu, X, LogIn, ArrowLeft} from 'lucide-react';
import {BrandLogo} from './BrandLogo';
import {PWAInstallButton} from './PWAInstallButton';

export type PublicRoute = 'landing' | 'login' | 'privacy' | 'terms';

interface NavbarProps {
  currentRoute: PublicRoute;
  onNavigate: (route: PublicRoute, sectionId?: string) => void;
}

const NAV_ITEMS = [
  {label: 'المميزات', sectionId: 'features'},
  {label: 'كيف يعمل', sectionId: 'how-it-works'},
  {label: 'الباقات', sectionId: 'pricing'},
  {label: 'الأسئلة الشائعة', sectionId: 'faq'},
];

export function Navbar({currentRoute, onNavigate}: NavbarProps) {
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);

  const handleSectionClick = (sectionId: string) => {
    setMobileMenuOpen(false);
    onNavigate('landing', sectionId);
  };

  return (
    <header className="sticky top-0 z-40 w-full border-b border-[#073D32]/8 bg-white/82 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-7xl items-center justify-between gap-4 px-4 sm:px-6 lg:h-[74px] lg:gap-8 lg:px-8">
        {/* Zone 1: Brand wordmark + icon */}
        <button
          type="button"
          onClick={() => {
            setMobileMenuOpen(false);
            onNavigate('landing');
          }}
          className="cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#075B45]"
          aria-label="العودة إلى الرئيسية - فصلاوي"
        >
          <BrandLogo />
        </button>

        {/* Zone 2: Desktop concise navigation links */}
        <nav
          aria-label="التنقل الرئيسي"
          className="hidden items-center gap-7 text-sm font-medium text-[#1B2E28] md:flex"
        >
          {NAV_ITEMS.map((item) => (
            <button
              key={item.sectionId}
              type="button"
              onClick={() => handleSectionClick(item.sectionId)}
              className="cursor-pointer whitespace-nowrap shrink-0 py-1.5 text-[#1B2E28]/85 transition-colors hover:text-[#075B45] focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#075B45]"
            >
              {item.label}
            </button>
          ))}
        </nav>

        {/* Zone 3: Actions */}
        <div className="hidden items-center gap-3 shrink-0 md:flex">
          <PWAInstallButton />
          <button
            type="button"
            onClick={() => onNavigate('login')}
            className={`inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-full border px-4 py-2 text-sm font-semibold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075B45] ${
              currentRoute === 'login'
                ? 'border-[#075B45] bg-[#EAF4EF] text-[#073D32]'
                : 'border-[#073D32]/15 bg-white text-[#073D32] hover:border-[#075B45]/40 hover:bg-[#EAF4EF]/60'
            }`}
          >
            <LogIn className="h-4 w-4" aria-hidden="true" />
            <span>تسجيل الدخول</span>
          </button>

          <button
            type="button"
            onClick={() => onNavigate('login')}
            className="inline-flex cursor-pointer items-center gap-2 whitespace-nowrap shrink-0 rounded-full bg-gradient-to-l from-[#075B45] to-[#073D32] px-5 py-2.5 text-sm font-bold text-white shadow-sm transition-transform hover:opacity-95 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075B45]"
          >
            <span>ابدأ مجانًا</span>
            <ArrowLeft className="h-4 w-4" aria-hidden="true" />
          </button>
        </div>

        {/* Mobile Menu Trigger */}
        <div className="flex items-center gap-2 md:hidden">
          <button
            type="button"
            onClick={() => {
              setMobileMenuOpen(false);
              onNavigate('login');
            }}
            className="inline-flex min-h-[40px] cursor-pointer items-center whitespace-nowrap shrink-0 rounded-full bg-[#075B45] px-4 py-2 text-xs font-bold text-white"
          >
            تسجيل الدخول
          </button>
          <button
            type="button"
            onClick={() => setMobileMenuOpen((prev) => !prev)}
            aria-expanded={mobileMenuOpen}
            aria-label={mobileMenuOpen ? 'إغلاق القائمة' : 'فتح القائمة'}
            className="inline-flex h-11 w-11 cursor-pointer items-center justify-center rounded-xl border border-[#073D32]/15 bg-white text-[#073D32]"
          >
            {mobileMenuOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Drawer */}
      {mobileMenuOpen && (
        <div className="border-t border-[#073D32]/10 bg-white px-4 py-4 md:hidden">
          <nav aria-label="قائمة الهاتف" className="flex flex-col gap-1">
            {NAV_ITEMS.map((item) => (
              <button
                key={item.sectionId}
                type="button"
                onClick={() => handleSectionClick(item.sectionId)}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-between rounded-xl px-3 py-2.5 text-right text-sm font-semibold text-[#1B2E28] hover:bg-[#EAF4EF]"
              >
                <span>{item.label}</span>
                <ArrowLeft className="h-4 w-4 text-[#64736D]" aria-hidden="true" />
              </button>
            ))}
            <div className="mt-2 flex flex-col gap-2 border-t border-[#073D32]/10 pt-3">
              <div className="flex justify-center">
                <PWAInstallButton />
              </div>
              <button
                type="button"
                onClick={() => {
                  setMobileMenuOpen(false);
                  onNavigate('login');
                }}
                className="flex min-h-[44px] w-full cursor-pointer items-center justify-center gap-2 rounded-xl bg-gradient-to-l from-[#075B45] to-[#073D32] px-4 py-2.5 text-sm font-bold text-white"
              >
                <span>جرّب فصلاوي مجانًا</span>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
            </div>
          </nav>
        </div>
      )}
    </header>
  );
}

import {Mail} from 'lucide-react';
import {BrandLogo} from './BrandLogo';
import {PWAInstallButton} from './PWAInstallButton';
import type {PublicRoute} from './Navbar';

interface FooterProps {
  onNavigate: (route: PublicRoute, sectionId?: string) => void;
}

export function Footer({onNavigate}: FooterProps) {
  return (
    <footer className="bg-[#073D32] text-white">
      <div className="mx-auto max-w-7xl px-4 py-12 sm:px-6 lg:px-8">
        <div className="grid grid-cols-1 gap-10 md:grid-cols-4">
          <div className="md:col-span-2">
            <button
              type="button"
              onClick={() => onNavigate('landing')}
              className="cursor-pointer rounded-xl focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-[#D4A63A]"
            >
              <BrandLogo variant="dark" />
            </button>
            <p className="mt-4 max-w-md text-sm leading-relaxed text-[#EAF4EF]/80">
              منصة عربية لإدارة حضور الطلاب بكروت QR، تنظيم المجموعات والمواعيد، متابعة
              المصروفات والدرجات، وتسهيل التواصل المنظم مع أولياء الأمور.
            </p>
          </div>

          <div>
            <h3 className="text-sm font-bold text-[#D4A63A]">أقسام المنصة</h3>
            <ul className="mt-4 space-y-2.5 text-sm text-[#EAF4EF]/85">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('landing', 'features')}
                  className="cursor-pointer transition-colors hover:text-white"
                >
                  المميزات الأساسية
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('landing', 'how-it-works')}
                  className="cursor-pointer transition-colors hover:text-white"
                >
                  كيف يعمل فصلاوي
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('landing', 'pricing')}
                  className="cursor-pointer transition-colors hover:text-white"
                >
                  الباقات والاشتراكات
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('landing', 'faq')}
                  className="cursor-pointer transition-colors hover:text-white"
                >
                  الأسئلة الشائعة
                </button>
              </li>
            </ul>
          </div>

          <div>
            <h3 className="text-sm font-bold text-[#D4A63A]">الخصوصية والتواصل</h3>
            <ul className="mt-4 space-y-2.5 text-sm text-[#EAF4EF]/85">
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('privacy')}
                  className="cursor-pointer transition-colors hover:text-white"
                >
                  سياسة الخصوصية وحماية البيانات
                </button>
              </li>
              <li>
                <button
                  type="button"
                  onClick={() => onNavigate('terms')}
                  className="cursor-pointer transition-colors hover:text-white"
                >
                  شروط الاستخدام والاشتراكات
                </button>
              </li>
              <li>
                <a
                  href="mailto:support@faslawy.app"
                  className="inline-flex items-center gap-2 text-[#EAF4EF]/90 transition-colors hover:text-white"
                >
                  <Mail className="h-4 w-4 text-[#D4A63A]" aria-hidden="true" />
                  <span dir="ltr">support@faslawy.app</span>
                </a>
              </li>
            </ul>
          </div>
        </div>

        <div className="mt-10 flex flex-col items-start justify-between gap-3 border-t border-white/12 pt-6 text-xs text-[#EAF4EF]/70 sm:flex-row sm:items-center">
          <p>© {new Date().getFullYear()} فصلاوي | FASLAWY. جميع الحقوق محفوظة.</p>
          <PWAInstallButton variant="dark" />
          <p>مصمم بعناية للعمل على هواتف Android وأجهزة الكمبيوتر.</p>
        </div>
      </div>
    </footer>
  );
}

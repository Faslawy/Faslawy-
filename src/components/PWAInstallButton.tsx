import {useState} from 'react';
import {createPortal} from 'react-dom';
import {Download, Smartphone, X} from 'lucide-react';
import {usePWAInstall} from '../lib/pwa';

interface PWAInstallButtonProps {
  variant?: 'light' | 'dark' | 'hero';
}

export function PWAInstallButton({variant = 'light'}: PWAInstallButtonProps) {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showGuide, setShowGuide] = useState(false);

  if (isInstalled) return null;

  const handleClick = async () => {
    if (isInstallable) {
      const accepted = await install();
      if (!accepted) return;
      return;
    }
    setShowGuide(true);
  };

  const buttonClasses =
    variant === 'dark'
      ? 'inline-flex min-h-[40px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-[#D4A63A]/50 bg-[#D4A63A]/15 px-3.5 py-1.5 text-xs font-bold text-[#D4A63A] transition-colors hover:bg-[#D4A63A]/25'
      : variant === 'hero'
        ? 'inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 whitespace-nowrap rounded-full border border-[#D4A63A]/50 bg-[#FFF9EB] px-6 py-3 text-base font-bold text-[#073D32] transition-colors hover:bg-[#D4A63A]/20 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075B45]'
        : 'inline-flex min-h-[40px] cursor-pointer items-center gap-2 whitespace-nowrap rounded-full border border-[#075B45]/25 bg-[#EAF4EF] px-3.5 py-1.5 text-xs font-bold text-[#073D32] transition-colors hover:bg-[#075B45] hover:text-white';

  const label = isIOS && !isInstallable ? 'تثبيت على iPhone' : 'تثبيت التطبيق';

  const modal =
    showGuide && typeof document !== 'undefined'
      ? createPortal(
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4"
            role="dialog"
            aria-modal="true"
            aria-labelledby="pwa-install-guide-title"
          >
            <div className="w-full max-w-md rounded-2xl bg-white p-6 text-right shadow-xl">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#EAF4EF] text-[#075B45]">
                    <Smartphone className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 id="pwa-install-guide-title" className="text-lg font-bold text-[#073D32]">
                    {isIOS ? 'تثبيت فصلاوي على iPhone / iPad' : 'تثبيت تطبيق فصلاوي على جهازك'}
                  </h3>
                </div>
                <button
                  type="button"
                  onClick={() => setShowGuide(false)}
                  aria-label="إغلاق"
                  className="inline-flex h-9 w-9 cursor-pointer items-center justify-center rounded-lg text-[#64736D] hover:bg-[#F5F8F6] hover:text-[#073D32]"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>

              {isIOS ? (
                <ol className="mt-4 space-y-2 text-sm leading-relaxed text-[#64736D]">
                  <li>
                    1. افتح الموقع في متصفح <strong>Safari</strong>.
                  </li>
                  <li>
                    2. اضغط على زر <strong>المشاركة (Share)</strong> أسفل الشاشة.
                  </li>
                  <li>
                    3. اختر <strong>إضافة إلى الشاشة الرئيسية (Add to Home Screen)</strong>.
                  </li>
                </ol>
              ) : (
                <div className="mt-4 space-y-3 text-sm leading-relaxed text-[#64736D]">
                  <p>
                    يعمل فصلاوي كتطبيق ويب (PWA) قابل للتثبيت على الهاتف والكمبيوتر بدون متجر:
                  </p>
                  <ol className="space-y-1.5">
                    <li>
                      1. افتح رابط الموقع مباشرة في <strong>Chrome</strong> أو <strong>Edge</strong>{' '}
                      (خارج شاشة المعاينة).
                    </li>
                    <li>
                      2. على <strong>Android</strong>: اضغط قائمة المتصفح (<strong>⋮</strong>) ثم اختر{' '}
                      <strong>تثبيت التطبيق / Install app</strong>.
                    </li>
                    <li>
                      3. على <strong>الكمبيوتر</strong>: اضغط أيقونة التثبيت في شريط العنوان بالأعلى.
                    </li>
                  </ol>
                </div>
              )}

              <button
                type="button"
                onClick={() => setShowGuide(false)}
                className="mt-5 min-h-[44px] w-full cursor-pointer rounded-xl bg-[#075B45] py-2 text-sm font-bold text-white transition-colors hover:bg-[#073D32]"
              >
                فهمت، إغلاق
              </button>
            </div>
          </div>,
          document.body,
        )
      : null;

  return (
    <>
      <button type="button" onClick={handleClick} className={buttonClasses}>
        <Download className={variant === 'hero' ? 'h-4 w-4 text-[#075B45]' : 'h-3.5 w-3.5'} aria-hidden="true" />
        <span>{label}</span>
      </button>
      {modal}
    </>
  );
}

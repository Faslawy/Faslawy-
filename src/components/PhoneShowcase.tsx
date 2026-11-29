import {useState} from 'react';
import {CheckCircle2, QrCode, Users, Bell, ShieldCheck} from 'lucide-react';

type PreviewMode = 'card' | 'scanner';

function StylizedQrSvg() {
  // Deterministic geometric QR illustration representing an opaque random student token
  const cells = [
    1,1,1,1,1,1,1,0,1,0,1,0,1,1,1,1,1,1,1,
    1,0,0,0,0,0,1,0,0,1,1,0,1,0,0,0,0,0,1,
    1,0,1,1,1,0,1,0,1,0,0,1,1,0,1,1,1,0,1,
    1,0,1,1,1,0,1,0,1,1,0,0,1,0,1,1,1,0,1,
    1,0,1,1,1,0,1,0,0,1,1,1,1,0,1,1,1,0,1,
    1,0,0,0,0,0,1,0,1,0,1,0,1,0,0,0,0,0,1,
    1,1,1,1,1,1,1,0,1,0,1,0,1,1,1,1,1,1,1,
    0,0,0,0,0,0,0,0,1,1,0,1,0,0,0,0,0,0,0,
    1,0,1,1,0,1,1,1,0,1,0,1,1,0,1,1,0,1,1,
    0,1,0,1,1,0,0,1,1,0,1,0,0,1,0,1,1,0,0,
    1,1,0,0,1,1,1,0,0,1,1,1,0,1,1,0,1,1,1,
    0,0,0,0,0,0,0,0,1,0,1,0,1,0,0,1,0,0,1,
    1,1,1,1,1,1,1,0,0,1,0,1,1,1,0,1,1,0,1,
    1,0,0,0,0,0,1,0,1,1,1,0,0,0,1,0,1,1,0,
    1,0,1,1,1,0,1,0,0,0,1,1,1,0,1,1,0,0,1,
    1,0,1,1,1,0,1,0,1,1,0,0,1,1,0,1,1,1,0,
    1,0,1,1,1,0,1,0,0,1,1,1,0,0,1,0,0,1,1,
    1,0,0,0,0,0,1,0,1,0,0,1,1,1,0,1,0,0,1,
    1,1,1,1,1,1,1,0,1,1,0,0,1,0,1,1,1,0,1,
  ];

  return (
    <svg viewBox="0 0 19 19" className="h-28 w-28 sm:h-32 sm:w-32" aria-label="نموذج كود QR رقمي">
      <rect width="19" height="19" fill="#FFFFFF" />
      {cells.map((v, i) =>
        v ? (
          <rect
            key={i}
            x={i % 19}
            y={Math.floor(i / 19)}
            width="0.92"
            height="0.92"
            rx="0.12"
            fill="#073D32"
          />
        ) : null,
      )}
    </svg>
  );
}

export function PhoneShowcase() {
  const [mode, setMode] = useState<PreviewMode>('card');

  return (
    <div className="relative mx-auto flex w-full max-w-[440px] flex-col items-center justify-center py-4 lg:py-0">
      {/* Subtle ambient glow matching emerald/mint visual identity */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute inset-4 rounded-full bg-gradient-to-tr from-[#0B8060]/18 via-[#EAF4EF] to-[#D4A63A]/15 blur-2xl"
      />

      {/* Interactive preview mode switcher */}
      <div
        role="tablist"
        aria-label="معاينة شاشات فصلاوي"
        className="relative z-20 mb-4 inline-flex items-center gap-1 rounded-full border border-[#073D32]/12 bg-white/90 p-1 shadow-sm"
      >
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'card'}
          onClick={() => setMode('card')}
          className={`cursor-pointer whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
            mode === 'card'
              ? 'bg-[#075B45] text-white'
              : 'text-[#1B2E28]/75 hover:text-[#073D32]'
          }`}
        >
          بطاقة الطالب الرقمية
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === 'scanner'}
          onClick={() => setMode('scanner')}
          className={`cursor-pointer whitespace-nowrap rounded-full px-3.5 py-1.5 text-xs font-bold transition-colors ${
            mode === 'scanner'
              ? 'bg-[#075B45] text-white'
              : 'text-[#1B2E28]/75 hover:text-[#073D32]'
          }`}
        >
          ماسح الحضور بالهاتف
        </button>
      </div>

      {/* Smartphone Mockup Container + Floating Liquid Glass Cards */}
      <div className="relative z-10 flex w-full items-center justify-center">
        {/* Floating glass card 1 (Desktop/Tablet) */}
        <div className="liquid-glass hidden sm:flex absolute -right-4 top-12 z-20 items-center gap-3 rounded-2xl px-3.5 py-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#0B8060] text-white shrink-0">
            <CheckCircle2 className="h-5 w-5" aria-hidden="true" />
          </span>
          <div className="text-right">
            <p className="text-xs font-bold text-[#073D32]">تم تسجيل الحضور بنجاح</p>
            <p className="text-[11px] text-[#64736D]">تأكيد فوري ومنع تكرار في الجلسة</p>
          </div>
        </div>

        {/* Floating glass card 2 */}
        <div className="liquid-glass hidden sm:flex absolute -right-6 top-36 z-20 items-center gap-3 rounded-2xl px-3.5 py-2.5">
          <span className="flex h-9 w-9 items-center justify-center rounded-full bg-[#EAF4EF] text-[#075B45] border border-[#075B45]/20 shrink-0">
            <Users className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="text-right">
            <p className="text-xs font-bold text-[#073D32]">متابعة حضور اليوم</p>
            <p className="text-[11px] text-[#64736D]">فصل الحضور عن الحالة المالية</p>
          </div>
        </div>

        {/* Floating glass card 3 */}
        <div className="liquid-glass hidden sm:flex absolute -left-3 bottom-16 z-20 items-center gap-2.5 rounded-2xl px-3.5 py-2.5">
          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[#073D32] text-[#D4A63A] shrink-0">
            <Bell className="h-4 w-4" aria-hidden="true" />
          </span>
          <div className="text-right">
            <p className="text-xs font-bold text-[#073D32]">إشعار ولي الأمر</p>
            <p className="text-[11px] text-[#64736D]">قوالب واتساب جاهزة بموافقة مسبقة</p>
          </div>
        </div>

        {/* Phone Device Frame */}
        <div className="w-[280px] sm:w-[295px] rounded-[36px] border-[7px] border-[#1B2E28] bg-[#F5F8F6] p-2.5 shadow-[0_24px_60px_-15px_rgba(7,61,50,0.32)]">
          {/* Top Notch */}
          <div className="mx-auto mb-2 h-4 w-24 rounded-full bg-[#1B2E28]" aria-hidden="true" />

          {/* Screen Content */}
          <div className="overflow-hidden rounded-[26px] border border-[#073D32]/10 bg-[#F5F8F6]">
            {/* App Top Bar */}
            <div className="flex items-center justify-between bg-gradient-to-l from-[#075B45] to-[#073D32] px-3.5 py-3 text-white">
              <div className="flex items-center gap-2">
                <img
                  src={`${import.meta.env.BASE_URL}assets/aistudio/file_00000000ca208243826f387140c2d2c6_f42dbc28.png`}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="h-6 w-6 rounded-md object-cover"
                />
                <span className="text-xs font-bold">فصلاوي</span>
              </div>
              <span className="text-[10px] font-medium text-[#EAF4EF]/90">نموذج توضيحي</span>
            </div>

            {mode === 'card' ? (
              <div className="space-y-2.5 p-3">
                {/* Student Summary */}
                <div className="flex items-center justify-between rounded-xl bg-white p-2.5 border border-[#073D32]/8">
                  <div>
                    <p className="text-xs font-bold text-[#1B2E28]">نموذج طالب · ٣ ثانوي</p>
                    <p className="text-[11px] text-[#64736D] tabular-nums" dir="ltr">
                      #01042
                    </p>
                  </div>
                  <span className="text-[11px] font-bold text-[#075B45]">حساب نشط</span>
                </div>

                {/* Emerald & Gold Digital QR Card */}
                <div className="rounded-2xl border border-[#D4A63A]/60 bg-gradient-to-br from-[#075B45] to-[#073D32] p-3 text-center text-white">
                  <p className="mb-2 text-[11px] font-bold text-[#D4A63A]">كارت الحضور الرقمي</p>
                  <div className="mx-auto inline-flex rounded-xl bg-white p-2 shadow-sm">
                    <StylizedQrSvg />
                  </div>
                  <p className="mt-2 text-[10px] text-[#EAF4EF]/90">
                    امسح الكود عند الدخول لتسجيل الحضور
                  </p>
                  <div className="mt-1.5 inline-block rounded-lg bg-[#D4A63A] px-3 py-0.5 text-[11px] font-extrabold text-[#073D32] tabular-nums">
                    كود الطالب: 01042
                  </div>
                </div>

                {/* Two separated status cards */}
                <div className="grid grid-cols-2 gap-2">
                  <div className="rounded-xl bg-white p-2.5 text-center border border-[#073D32]/8">
                    <p className="text-[10px] text-[#64736D]">سجل الحضور</p>
                    <p className="mt-0.5 text-xs font-bold text-[#075B45]">حاضر · جلسة نشطة</p>
                  </div>
                  <div className="rounded-xl bg-white p-2.5 text-center border border-[#073D32]/8">
                    <p className="text-[10px] text-[#64736D]">الموقف المالي</p>
                    <p className="mt-0.5 text-xs font-bold text-[#1B2E28]">مستقل عن الحضور</p>
                  </div>
                </div>
              </div>
            ) : (
              <div className="space-y-2.5 p-3">
                {/* Active Group Header */}
                <div className="rounded-xl bg-white p-2.5 border border-[#073D32]/8">
                  <p className="text-[10px] text-[#64736D]">الجلسة المختارة</p>
                  <p className="text-xs font-bold text-[#073D32]">مجموعة السبت · ٤:٠٠ مساءً</p>
                </div>

                {/* Camera Scan Frame */}
                <div className="relative flex flex-col items-center justify-center rounded-2xl bg-[#073D32] p-4 text-center text-white">
                  <div className="relative flex h-32 w-32 items-center justify-center rounded-2xl border-2 border-[#D4A63A] bg-[#075B45]/40">
                    <QrCode className="h-14 w-14 text-[#EAF4EF]/85" aria-hidden="true" />
                    <span
                      aria-hidden="true"
                      className="absolute inset-x-2 top-1/2 h-0.5 bg-[#D4A63A]"
                    />
                  </div>
                  <p className="mt-2.5 text-[11px] text-[#EAF4EF]">
                    وجّه الكاميرا نحو الكارت أو أدخل الكود يدويًا
                  </p>
                </div>

                {/* Result Card */}
                <div className="flex items-center justify-between rounded-xl border border-[#0B8060]/30 bg-[#EAF4EF] p-2.5">
                  <div className="flex items-center gap-2">
                    <ShieldCheck className="h-4 w-4 text-[#075B45] shrink-0" aria-hidden="true" />
                    <div>
                      <p className="text-xs font-bold text-[#073D32]">تحقق فوري في الخادم</p>
                      <p className="text-[10px] text-[#1B2E28]/75">منع تكرار الحضور تلقائيًا</p>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}

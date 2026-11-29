import {useEffect, useState} from 'react';
import {
  QrCode,
  Wallet,
  CreditCard,
  Users,
  CalendarClock,
  GraduationCap,
  ShieldCheck,
  MessageSquareText,
  ChevronDown,
  ArrowLeft,
  Play,
  Sparkles,
  Check,
} from 'lucide-react';
import {PhoneShowcase} from '../components/PhoneShowcase';
import {PWAInstallButton} from '../components/PWAInstallButton';
import type {PublicRoute} from '../components/Navbar';
import {fetchPublicPlans, type PublicPlanRow} from '../lib/supabaseApi';

interface LandingPageProps {
  onNavigate: (route: PublicRoute, sectionId?: string) => void;
}

type PublicPlan = PublicPlanRow;

const HOW_IT_WORKS_STEPS = [
  {
    step: '01',
    title: 'تجهيز حساب المعلم والباقة',
    description:
      'يُنشئ مالك المنصة حساب المعلم أو السنتر ويحدد الباقة والحدود التشغيلية المناسبة لعمله.',
  },
  {
    step: '02',
    title: 'إضافة المجموعات والطلاب وإصدار الكروت',
    description:
      'ينشئ المعلم المجموعات ومواعيدها، ويضيف الطلاب بأكواد رقمية محفوظة وكروت QR آمنة قابلة للطباعة.',
  },
  {
    step: '03',
    title: 'مسح الكارت عند باب الحصة',
    description:
      'يختار المعلم أو المساعد جلسة اليوم ويمسح كارت الطالب بكاميرا الهاتف أو يكتب كوده يدويًا في ثوانٍ.',
  },
  {
    step: '04',
    title: 'متابعة المصروفات والدرجات وولي الأمر',
    description:
      'مراجعة كشوف الحضور والمدفوعات وإغلاق اليومية ورصد الدرجات وإرسال رسائل واتساب منظمة.',
  },
];

const CORE_FEATURES = [
  {
    icon: QrCode,
    title: 'الحضور الذكي بالـ QR والكود الرقمي',
    description:
      'تسجيل الحضور بكاميرا الهاتف مع مسار بديل دائم لإدخال الكود يدويًا أو البحث بالاسم، ومنع تكرار الحضور في الجلسة نفسها.',
    span: 'lg:col-span-2',
  },
  {
    icon: CreditCard,
    title: 'كروت رقمية ومحرر قوالب مخصص',
    description:
      'إصدار كارت لكل طالب برمز عشوائي آمن قابل للإبطال، مع إمكانية رفع تصميم السنتر وضبط مواقع البيانات وتصدير الكروت للطباعة.',
    span: 'lg:col-span-1',
  },
  {
    icon: Wallet,
    title: 'دفتر المصروفات وإغلاق اليومية',
    description:
      'حساب رصيد الطالب من المطالبات والمدفوعات المسجلة، فصل حالة الحضور عن المديونية، وتسجيل المصروفات وجرد اليومية بدقة.',
    span: 'lg:col-span-1',
  },
  {
    icon: CalendarClock,
    title: 'إدارة المجموعات والجلسات الفعلية',
    description:
      'انتماء الطالب لأكثر من مجموعة، جدول مواعيد أسبوعي، جلسات حضور محددة بالوقت وفترة السماح لحساب التأخير بدقة.',
    span: 'lg:col-span-1',
  },
  {
    icon: GraduationCap,
    title: 'سجل الامتحانات والدرجات والواجبات',
    description:
      'رصد درجات الامتحانات (مقالي أو اختيار من متعدد) ومتابعة تسليم الواجبات مع متوسطات الأداء وتقارير قابلة للتصدير.',
    span: 'lg:col-span-1',
  },
  {
    icon: ShieldCheck,
    title: 'صلاحيات المساعدين وعزل البيانات',
    description:
      'تحديد صلاحيات كل موظف بدقة (الحضور، التحصيل، الدرجات) مع حجب تقارير الأرباح الكلية ومصروفات المعلم إلا بإذن صريح.',
    span: 'lg:col-span-1',
  },
  {
    icon: MessageSquareText,
    title: 'قوالب واتساب وبوابة ولي الأمر',
    description:
      'تجهيز رسائل الحضور والغياب والدرجات والمستحقات لمراجعتها وإرسالها يدويًا بعد موافقة ولي الأمر، وبوابة قراءة فقط لمتابعة الأبناء.',
    span: 'lg:col-span-2',
  },
];

const PLAN_TIERS = [
  {
    name: 'الباقة التأسيسية',
    audience: 'للمعلم المستقل في بداية تنظيم مجموعاته',
    description: 'تشمل إدارة الطلاب والمجموعات، كروت QR الرقمية، وتسجيل الحضور بالكاميرا أو الكود.',
    highlights: [
      'مساحة بيانات معزولة بالكامل للمعلم',
      'كروت QR قابلة للإلغاء وإعادة الإصدار',
      'فصل حالة الحضور عن الحالة المالية',
    ],
    featured: false,
  },
  {
    name: 'باقة المعلم والسنتر المتقدمة',
    audience: 'للمعلمين أصحاب المجموعات المتعددة وفريق المساعدين',
    description:
      'تضيف الحسابات المالية الكاملة، إغلاق اليومية، المساعدين بصلاحيات مخصصة، والامتحانات والواجبات.',
    highlights: [
      'مساعدون بصلاحيات تفصيلية محمية من الخادم',
      'دفتر مطالبات ومدفوعات وعكس حركات موثق',
      'محرر قالب الكارت المخصص وتصدير الكشوف',
    ],
    featured: true,
  },
  {
    name: 'باقة المراكز المخصصة',
    audience: 'للسناتر الكبيرة التي تحتاج حدودًا مرنة ومخصصة',
    description:
      'حدود مرنة للطلاب والمجموعات والمساعدين والامتحانات يضبطها مالك المنصة حسب احتياج المركز.',
    highlights: [
      'حدود مخصصة يضبطها مالك المنصة مباشرة',
      'دعم فني عبر جلسات موثقة في سجل التدقيق',
      'الحفاظ الكامل على البيانات عند انتهاء الاشتراك',
    ],
    featured: false,
  },
];

const FAQ_ITEMS = [
  {
    question: 'كيف يعمل نظام QR في تسجيل الحضور؟',
    answer:
      'كل طالب يحصل على كارت رقمي به رمز QR عشوائي آمن لا يكشف بياناته الشخصية. عند باب الحصة، يختار المعلم أو المساعد الجلسة الحالية ويمسح الكارت بكاميرا الهاتف لتسجيل الحضور فورًا ومنع التكرار داخل الجلسة نفسها.',
  },
  {
    question: 'هل أحتاج إلى تحميل تطبيق خاص من المتجر؟',
    answer:
      'لا، فصلاوي يعمل مباشرة من متصفح الهاتف أو الكمبيوتر، ويمكن تثبيته على شاشة هاتف Android كتطبيق ويب (PWA) لفتح الماسح بسرعة في المراحل القادمة.',
  },
  {
    question: 'هل يعمل فصلاوي على هاتف Android بالكامل؟',
    answer:
      'نعم، الواجهة مصممة أولًا لهواتف Android (من عرض 360px فأكثر) بدون تمرير أفقي مزعج، مع دعم الكاميرا عبر المتصفح وبديل دائم لإدخال كود الطالب يدويًا أو البحث بالاسم إذا لم تتوفر الكاميرا.',
  },
  {
    question: 'كيف أضيف مساعدًا دون كشف حساباتي الخاصة؟',
    answer:
      'من لوحة المعلم يمكنك إنشاء حساب للمساعد وتحديد الصلاحيات المسموح بها فقط (مثل مسح الحضور أو تسجيل دفعة)، بينما تظل أرباحك الكلية ومصروفات السنتر محجوبة عنه على مستوى الخادم وقاعدة البيانات.',
  },
  {
    question: 'ماذا يحدث لبياناتي عند انتهاء الباقة أو تعليقها؟',
    answer:
      'لا تُحذف بيانات الطلاب أو سجلات الحضور أو الدفتر المالي تلقائيًا أبدًا. عند انتهاء الباقة يتوقف إنشاء السجلات الجديدة المدفوعة فقط، مع إتاحة التجديد أو تصدير بياناتك حسب سياسة الاشتراك.',
  },
];

export function LandingPage({onNavigate}: LandingPageProps) {
  const [openFaqIndex, setOpenFaqIndex] = useState<number | null>(0);
  const [publicPlans, setPublicPlans] = useState<PublicPlan[]>([]);

  useEffect(() => {
    let active = true;
    fetchPublicPlans()
      .then((plans) => {
        if (active) {
          setPublicPlans(plans);
        }
      })
      .catch(() => {
        // Keep honest default overview when offline or before plans are published
      });
    return () => {
      active = false;
    };
  }, []);

  const scrollToHowItWorks = () => {
    const el = document.getElementById('how-it-works');
    el?.scrollIntoView({behavior: 'smooth'});
  };

  return (
    <main>
      {/* Hero Section */}
      <section className="relative overflow-hidden bg-gradient-to-b from-[#EAF4EF]/65 via-[#F5F8F6] to-[#F5F8F6] pt-8 pb-12 sm:pt-12 lg:pt-16 lg:pb-16">
        {/* Subtle bottom emerald wave accent matching reference landing image */}
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -bottom-24 -right-24 h-64 w-64 rounded-full bg-[#075B45]/10 blur-3xl"
        />

        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="grid grid-cols-1 items-center gap-10 lg:grid-cols-12 lg:gap-12">
            {/* Hero Copy (Right in RTL) */}
            <div className="lg:col-span-6 text-right">
              <div className="inline-flex items-center gap-2 rounded-full border border-[#075B45]/15 bg-white/85 px-3.5 py-1.5 text-xs font-bold text-[#075B45] shadow-xs">
                <Sparkles className="h-3.5 w-3.5 text-[#D4A63A]" aria-hidden="true" />
                <span>نظام إدارة الدروس والسناتر التعليمية</span>
              </div>

              <h1 className="mt-5 text-balance text-[clamp(2rem,4.2vw,3.35rem)] font-extrabold leading-[1.22] text-[#073D32]">
                <span className="relative inline-block text-[#D4A63A]">
                  فصلاوي
                  <svg
                    viewBox="0 0 180 14"
                    fill="none"
                    aria-hidden="true"
                    className="absolute -bottom-1.5 right-0 w-full"
                  >
                    <path
                      d="M3 10C48 2 132 2 177 9"
                      stroke="#D4A63A"
                      strokeWidth="3.5"
                      strokeLinecap="round"
                    />
                  </svg>
                </span>
                .. إدارة حضور الطلاب والمصاريف{' '}
                <span className="text-[#0B8060]">في ثوانٍ</span>
              </h1>

              <p className="mt-5 max-w-xl text-base leading-relaxed text-[#64736D] sm:text-lg">
                منصة متكاملة للمعلمين والسناتر لتسجيل الحضور بكروت QR أو الكود الرقمي،
                تنظيم الطلاب والمجموعات والمصروفات، رصد الدرجات، ومتابعة ولي الأمر بوضوح
                ومن مكان واحد.
              </p>

              {/* CTA Buttons */}
              <div className="mt-7 flex flex-wrap items-center gap-3.5">
                <button
                  type="button"
                  onClick={() => onNavigate('login')}
                  className="inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-full bg-gradient-to-l from-[#075B45] to-[#073D32] px-7 py-3 text-base font-bold text-white shadow-md transition-transform hover:opacity-95 active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075B45]"
                >
                  <span>جرّب فصلاوي مجانًا</span>
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" />
                </button>

                <button
                  type="button"
                  onClick={scrollToHowItWorks}
                  className="inline-flex min-h-[48px] cursor-pointer items-center justify-center gap-2 rounded-full border border-[#075B45]/25 bg-white px-6 py-3 text-base font-bold text-[#073D32] transition-colors hover:bg-[#EAF4EF] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#075B45]"
                >
                  <Play className="h-4 w-4 text-[#0B8060]" aria-hidden="true" />
                  <span>شاهد كيف يعمل</span>
                </button>

                <PWAInstallButton variant="hero" />
              </div>

              <p className="mt-5 text-xs font-medium text-[#64736D]">
                مصمم أولًا للهاتف · بيانات كل معلم معزولة بالكامل · بلا تعقيد أو تطبيقات إضافية
              </p>
            </div>

            {/* Interactive Phone Mockup (Left in RTL) */}
            <div className="lg:col-span-6">
              <PhoneShowcase />
            </div>
          </div>

          {/* Bottom 3-Pillar Liquid Glass Bar (Matches reference hero bottom strip) */}
          <div className="liquid-glass mt-10 grid grid-cols-1 divide-y divide-[#073D32]/10 rounded-2xl p-2 sm:mt-14 md:grid-cols-3 md:divide-y-0 md:divide-x md:divide-x-reverse">
            <div className="flex items-center gap-3.5 p-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#075B45] to-[#0B8060] text-white shadow-xs">
                <QrCode className="h-6 w-6" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#073D32]">حضور ذكي</h2>
                <p className="text-xs text-[#64736D]">بمسح QR أو الكود اليدوي دون تكرار</p>
              </div>
            </div>

            <div className="flex items-center gap-3.5 p-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#075B45] to-[#0B8060] text-white shadow-xs">
                <CreditCard className="h-6 w-6" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#073D32]">كروت QR رقمية</h2>
                <p className="text-xs text-[#64736D]">تصميم مخصص وقالب افتراضي جاهز للطباعة</p>
              </div>
            </div>

            <div className="flex items-center gap-3.5 p-4">
              <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br from-[#075B45] to-[#0B8060] text-white shadow-xs">
                <Wallet className="h-6 w-6" aria-hidden="true" />
              </div>
              <div>
                <h2 className="text-base font-bold text-[#073D32]">متابعة المصاريف</h2>
                <p className="text-xs text-[#64736D]">دفتر حركات واضح وإغلاق يومية شفاف</p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {/* How It Works Section */}
      <section id="how-it-works" className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-sm font-bold text-[#0B8060]">آلية العمل اليومية</p>
            <h2 className="mt-2 text-balance text-2xl font-extrabold text-[#073D32] sm:text-3xl">
              كيف يدير فصلاوي يومك الدراسي في أربع خطوات واضحة
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#64736D] sm:text-base">
              تدفق عمل بسيط يبدأ من إعداد حسابك وحتى متابعة ولي الأمر، بدون خطوات مكررة أو
              دفاتر ورقية ضائعة.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 sm:grid-cols-2 lg:grid-cols-4">
            {HOW_IT_WORKS_STEPS.map((item) => (
              <div
                key={item.step}
                className="flex flex-col justify-between rounded-2xl border border-[#073D32]/10 bg-[#F5F8F6] p-6 transition-colors hover:border-[#075B45]/30"
              >
                <div>
                  <span className="inline-block text-2xl font-extrabold text-[#D4A63A] tabular-nums">
                    {item.step}
                  </span>
                  <h3 className="mt-3 text-lg font-bold text-[#073D32]">{item.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#64736D]">{item.description}</p>
                </div>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Core Features Bento Grid */}
      <section id="features" className="bg-[#F5F8F6] py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-sm font-bold text-[#0B8060]">المميزات الأساسية</p>
            <h2 className="mt-2 text-balance text-2xl font-extrabold text-[#073D32] sm:text-3xl">
              كل أدوات التشغيل اليومي للمعلم والسنتر في مكان واحد
            </h2>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-5 md:grid-cols-2 lg:grid-cols-3">
            {CORE_FEATURES.map((feature) => {
              const Icon = feature.icon;
              return (
                <article
                  key={feature.title}
                  className={`${feature.span} rounded-2xl border border-[#073D32]/10 bg-white p-6 shadow-xs transition-transform hover:-translate-y-0.5`}
                >
                  <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF4EF] text-[#075B45]">
                    <Icon className="h-5 w-5" aria-hidden="true" />
                  </div>
                  <h3 className="mt-4 text-lg font-bold text-[#073D32]">{feature.title}</h3>
                  <p className="mt-2 text-sm leading-relaxed text-[#64736D]">
                    {feature.description}
                  </p>
                </article>
              );
            })}
          </div>
        </div>
      </section>

      {/* Pricing & Plans (Honest dynamic-ready structure — no fake prices/limits) */}
      <section id="pricing" className="bg-white py-16 sm:py-20">
        <div className="mx-auto max-w-7xl px-4 sm:px-6 lg:px-8">
          <div className="max-w-2xl">
            <p className="text-sm font-bold text-[#0B8060]">الباقات والاشتراكات</p>
            <h2 className="mt-2 text-balance text-2xl font-extrabold text-[#073D32] sm:text-3xl">
              باقات مرنة تناسب المعلم المستقل والسناتر التعليمية
            </h2>
            <p className="mt-3 text-sm leading-relaxed text-[#64736D] sm:text-base">
              تُضبط الأسعار والحدود الدقيقة لكل باقة مباشرة من لوحة تحكم مالك المنصة عند
              تفعيل قاعدة البيانات، مع الحفاظ الكامل على سجلاتك عند انتهاء الاشتراك دون حذف
              تلقائي.
            </p>
          </div>

          <div className="mt-10 grid grid-cols-1 gap-6 lg:grid-cols-3">
            {publicPlans.length > 0
              ? publicPlans.map((plan, idx) => {
                  const featured = idx === 1 || (publicPlans.length === 1 && idx === 0);
                  return (
                    <div
                      key={plan.id}
                      className={`flex flex-col justify-between rounded-2xl p-6 ${
                        featured
                          ? 'border-2 border-[#D4A63A] bg-gradient-to-b from-[#073D32] to-[#075B45] text-white shadow-md'
                          : 'border border-[#073D32]/12 bg-[#F5F8F6] text-[#1B2E28]'
                      }`}
                    >
                      <div>
                        <h3
                          className={`text-xl font-extrabold ${
                            featured ? 'text-white' : 'text-[#073D32]'
                          }`}
                        >
                          {plan.name}
                        </h3>
                        <div className="mt-3 flex items-baseline gap-1.5">
                          <span
                            className={`text-3xl font-extrabold tabular-nums ${
                              featured ? 'text-[#D4A63A]' : 'text-[#075B45]'
                            }`}
                          >
                            {plan.price_egp === 0 ? 'مجانية' : `${plan.price_egp.toLocaleString('ar-EG')} ج.م`}
                          </span>
                          <span
                            className={`text-xs font-medium ${
                              featured ? 'text-[#EAF4EF]/85' : 'text-[#64736D]'
                            }`}
                          >
                            / {plan.duration_days} يوم
                          </span>
                        </div>
                        {plan.description && (
                          <p
                            className={`mt-3 text-sm leading-relaxed ${
                              featured ? 'text-[#EAF4EF]/90' : 'text-[#64736D]'
                            }`}
                          >
                            {plan.description}
                          </p>
                        )}

                        <ul className="mt-6 space-y-3">
                          <li className="flex items-start gap-2.5 text-sm">
                            <Check
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                featured ? 'text-[#D4A63A]' : 'text-[#0B8060]'
                              }`}
                              aria-hidden="true"
                            />
                            <span>
                              الحد الأقصى للطلاب:{' '}
                              {plan.max_students === null ? 'غير محدود' : `${plan.max_students} طالب`}
                            </span>
                          </li>
                          <li className="flex items-start gap-2.5 text-sm">
                            <Check
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                featured ? 'text-[#D4A63A]' : 'text-[#0B8060]'
                              }`}
                              aria-hidden="true"
                            />
                            <span>
                              المجموعات:{' '}
                              {plan.max_groups === null ? 'غير محدود' : `${plan.max_groups} مجموعة`}
                            </span>
                          </li>
                          <li className="flex items-start gap-2.5 text-sm">
                            <Check
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                featured ? 'text-[#D4A63A]' : 'text-[#0B8060]'
                              }`}
                              aria-hidden="true"
                            />
                            <span>
                              المساعدون:{' '}
                              {plan.max_assistants === null ? 'غير محدود' : `${plan.max_assistants} مساعد`}
                            </span>
                          </li>
                          <li className="flex items-start gap-2.5 text-sm">
                            <Check
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                featured ? 'text-[#D4A63A]' : 'text-[#0B8060]'
                              }`}
                              aria-hidden="true"
                            />
                            <span>
                              الامتحانات الشهرية:{' '}
                              {plan.max_monthly_exams === null
                                ? 'غير محدود'
                                : `${plan.max_monthly_exams} امتحان`}
                            </span>
                          </li>
                        </ul>
                      </div>

                      <div className="mt-8">
                        <button
                          type="button"
                          onClick={() => onNavigate('login')}
                          className={`min-h-[44px] w-full cursor-pointer rounded-xl px-4 py-2.5 text-sm font-bold transition-colors ${
                            featured
                              ? 'bg-[#D4A63A] text-[#073D32] hover:bg-[#e0b44a]'
                              : 'bg-[#075B45] text-white hover:bg-[#073D32]'
                          }`}
                        >
                          طلب تفعيل الباقة
                        </button>
                      </div>
                    </div>
                  );
                })
              : PLAN_TIERS.map((tier) => (
                  <div
                    key={tier.name}
                    className={`flex flex-col justify-between rounded-2xl p-6 ${
                      tier.featured
                        ? 'border-2 border-[#D4A63A] bg-gradient-to-b from-[#073D32] to-[#075B45] text-white shadow-md'
                        : 'border border-[#073D32]/12 bg-[#F5F8F6] text-[#1B2E28]'
                    }`}
                  >
                    <div>
                      <h3
                        className={`text-xl font-extrabold ${
                          tier.featured ? 'text-white' : 'text-[#073D32]'
                        }`}
                      >
                        {tier.name}
                      </h3>
                      <p
                        className={`mt-1 text-xs font-medium ${
                          tier.featured ? 'text-[#D4A63A]' : 'text-[#0B8060]'
                        }`}
                      >
                        {tier.audience}
                      </p>
                      <p
                        className={`mt-4 text-sm leading-relaxed ${
                          tier.featured ? 'text-[#EAF4EF]/90' : 'text-[#64736D]'
                        }`}
                      >
                        {tier.description}
                      </p>

                      <ul className="mt-6 space-y-3">
                        {tier.highlights.map((point) => (
                          <li key={point} className="flex items-start gap-2.5 text-sm">
                            <Check
                              className={`mt-0.5 h-4 w-4 shrink-0 ${
                                tier.featured ? 'text-[#D4A63A]' : 'text-[#0B8060]'
                              }`}
                              aria-hidden="true"
                            />
                            <span className={tier.featured ? 'text-white/95' : 'text-[#1B2E28]'}>
                              {point}
                            </span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="mt-8">
                      <button
                        type="button"
                        onClick={() => onNavigate('login')}
                        className={`min-h-[44px] w-full cursor-pointer rounded-xl px-4 py-2.5 text-sm font-bold transition-colors ${
                          tier.featured
                            ? 'bg-[#D4A63A] text-[#073D32] hover:bg-[#e0b44a]'
                            : 'bg-[#075B45] text-white hover:bg-[#073D32]'
                        }`}
                      >
                        طلب تفعيل الباقة
                      </button>
                    </div>
                  </div>
                ))}
          </div>
        </div>
      </section>

      {/* FAQ Section */}
      <section id="faq" className="bg-[#F5F8F6] py-16 sm:py-20">
        <div className="mx-auto max-w-4xl px-4 sm:px-6 lg:px-8">
          <div className="text-center">
            <p className="text-sm font-bold text-[#0B8060]">إجابات واضحة</p>
            <h2 className="mt-2 text-2xl font-extrabold text-[#073D32] sm:text-3xl">
              الأسئلة الشائعة حول فصلاوي
            </h2>
          </div>

          <div className="mt-10 space-y-3">
            {FAQ_ITEMS.map((item, idx) => {
              const isOpen = openFaqIndex === idx;
              return (
                <div
                  key={item.question}
                  className="overflow-hidden rounded-2xl border border-[#073D32]/10 bg-white"
                >
                  <button
                    type="button"
                    aria-expanded={isOpen}
                    onClick={() => setOpenFaqIndex(isOpen ? null : idx)}
                    className="flex min-h-[56px] w-full cursor-pointer items-center justify-between gap-4 px-5 py-4 text-right font-bold text-[#073D32] hover:bg-[#EAF4EF]/40"
                  >
                    <span className="text-sm sm:text-base">{item.question}</span>
                    <ChevronDown
                      className={`h-5 w-5 shrink-0 text-[#075B45] transition-transform ${
                        isOpen ? 'rotate-180' : ''
                      }`}
                      aria-hidden="true"
                    />
                  </button>
                  {isOpen && (
                    <div className="border-t border-[#073D32]/8 px-5 py-4 text-sm leading-relaxed text-[#64736D]">
                      {item.answer}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Final CTA Section */}
      <section className="bg-white py-14 sm:py-16">
        <div className="mx-auto max-w-5xl px-4 sm:px-6 lg:px-8">
          <div className="rounded-3xl bg-gradient-to-l from-[#073D32] to-[#075B45] px-6 py-10 text-center text-white shadow-md sm:px-12">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-2xl bg-white/10 text-[#D4A63A]">
              <Users className="h-6 w-6" aria-hidden="true" />
            </div>
            <h2 className="mt-4 text-balance text-2xl font-extrabold sm:text-3xl">
              ابدأ تنظيم مجموعاتك وحضور طلابك بوضوح اليوم
            </h2>
            <p className="mx-auto mt-3 max-w-xl text-sm leading-relaxed text-[#EAF4EF]/90 sm:text-base">
              سجّل دخولك أو تواصل معنا لتجهيز مساحة العمل المستقلة الخاصة بك وبدء إصدار كروت
              الطلاب الرقمية.
            </p>
            <div className="mt-7 flex flex-wrap items-center justify-center gap-3">
              <button
                type="button"
                onClick={() => onNavigate('login')}
                className="inline-flex min-h-[46px] cursor-pointer items-center gap-2 rounded-full bg-[#D4A63A] px-7 py-2.5 text-sm font-extrabold text-[#073D32] transition-transform hover:bg-[#e0b44a] active:scale-[0.98]"
              >
                <span>الدخول إلى المنصة</span>
                <ArrowLeft className="h-4 w-4" aria-hidden="true" />
              </button>
              <button
                type="button"
                onClick={() => onNavigate('privacy')}
                className="inline-flex min-h-[46px] cursor-pointer items-center rounded-full border border-white/25 px-6 py-2.5 text-sm font-bold text-white transition-colors hover:bg-white/10"
              >
                سياسة الخصوصية وحماية البيانات
              </button>
            </div>
          </div>
        </div>
      </section>
    </main>
  );
}

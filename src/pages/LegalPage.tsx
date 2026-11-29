import {ArrowRight, ShieldCheck} from 'lucide-react';
import type {PublicRoute} from '../components/Navbar';

interface LegalPageProps {
  mode: 'privacy' | 'terms';
  onNavigate: (route: PublicRoute) => void;
}

export function LegalPage({mode, onNavigate}: LegalPageProps) {
  const isPrivacy = mode === 'privacy';

  return (
    <main className="mx-auto max-w-4xl px-4 py-12 sm:px-6 lg:px-8">
      <div className="rounded-3xl border border-[#073D32]/10 bg-white p-6 sm:p-10">
        <button
          type="button"
          onClick={() => onNavigate('landing')}
          className="inline-flex cursor-pointer items-center gap-1.5 text-sm font-bold text-[#075B45] hover:underline"
        >
          <ArrowRight className="h-4 w-4" aria-hidden="true" />
          <span>العودة إلى الرئيسية</span>
        </button>

        <div className="mt-6 flex items-center gap-3">
          <span className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#EAF4EF] text-[#075B45]">
            <ShieldCheck className="h-6 w-6" aria-hidden="true" />
          </span>
          <h1 className="text-2xl font-extrabold text-[#073D32] sm:text-3xl">
            {isPrivacy ? 'سياسة الخصوصية وحماية البيانات' : 'شروط الاستخدام والاشتراكات'}
          </h1>
        </div>

        {isPrivacy ? (
          <div className="mt-6 space-y-5 text-sm leading-relaxed text-[#1B2E28]/90 sm:text-base">
            <section>
              <h2 className="text-lg font-bold text-[#073D32]">1. عزل بيانات المعلمين والطلاب</h2>
              <p className="mt-1.5 text-[#64736D]">
                تُخزَّن بيانات كل معلم أو سنتر في مساحة معزولة تمامًا على مستوى قاعدة البيانات
                (Row Level Security)، ولا يطّلع أي معلم على طلاب أو حسابات معلم آخر.
              </p>
            </section>
            <section>
              <h2 className="text-lg font-bold text-[#073D32]">2. أمان الكارت الرقمي وQR</h2>
              <p className="mt-1.5 text-[#64736D]">
                لا يحتوي رمز الاستجابة السريعة (QR) على رقم هاتف أو درجات أو بيانات مالية، بل
                يحمل رمزًا عشوائيًا للتحقق من الهوية أثناء تسجيل الحضور ويمكن إبطاله وإعادة إصداره
                في أي وقت.
              </p>
            </section>
            <section>
              <h2 className="text-lg font-bold text-[#073D32]">
                3. رسائل واتساب وموافقة ولي الأمر
              </h2>
              <p className="mt-1.5 text-[#64736D]">
                يُحفظ تفضيل ولي الأمر للموافقة على استلام إشعارات الحضور أو الدرجات أو المستحقات،
                مع احترام طلبات إيقاف الرسائل وعدم إرسال بيانات حساسة لمجموعات عامة.
              </p>
            </section>
          </div>
        ) : (
          <div className="mt-6 space-y-5 text-sm leading-relaxed text-[#1B2E28]/90 sm:text-base">
            <section>
              <h2 className="text-lg font-bold text-[#073D32]">1. الحسابات والصلاحيات</h2>
              <p className="mt-1.5 text-[#64736D]">
                يدير المعلم مساحة عمله ومساعديه وفق الصلاحيات الممنوحة لكل موظف، وتُخصص بوابة
                الطالب وولي الأمر للاطلاع فقط دون أي صلاحية للتعديل.
              </p>
            </section>
            <section>
              <h2 className="text-lg font-bold text-[#073D32]">2. الاشتراكات وانتهاء الباقة</h2>
              <p className="mt-1.5 text-[#64736D]">
                عند انتهاء الباقة تتوقف العمليات الجديدة الخاضعة للاشتراك دون حذف بيانات المعلم أو
                سجلاته التاريخية، ويمكن إعادة تفعيل الحساب بالتجديد من خلال إدارة المنصة.
              </p>
            </section>
          </div>
        )}
      </div>
    </main>
  );
}

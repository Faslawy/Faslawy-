-- ============================================================================
-- FASLAWY v2.0 — ISOLATED TEST SEED DATA (DO NOT RUN IN PRODUCTION)
-- Note: Create auth.users first in Supabase Auth Dashboard, then insert plans
-- and demo records strictly for staging/testing environments.
-- ============================================================================

INSERT INTO public.plans (name, description, price_egp, duration_days, max_students, max_groups, max_assistants, max_monthly_exams, is_public, is_active)
VALUES
  ('الباقة التجريبية', 'تجربة النظام للمعلم المستقل', 0.00, 14, 30, 3, 1, 5, true, true),
  ('الباقة الفضية', 'للمعلمين أصحاب المجموعات المتعددة', 350.00, 30, 500, 15, 3, 25, true, true),
  ('الباقة الذهبية', 'للسناتر والمراكز التعليمية الكبيرة', 750.00, 30, 1500, 50, 10, NULL, true, true)
ON CONFLICT (name) DO NOTHING;

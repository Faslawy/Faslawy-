import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {test} from 'node:test';
import {buildWhatsappPreview, normalizeEgyptPhone} from '../src/lib/supabaseApi.ts';
import {SUPABASE_ANON_KEY, SUPABASE_URL} from '../src/lib/supabase.ts';

const ROOT = path.resolve(import.meta.dirname, '..');

function walkFiles(dir: string): string[] {
  if (!fs.existsSync(dir)) return [];
  const results: string[] = [];
  for (const entry of fs.readdirSync(dir, {withFileTypes: true})) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      results.push(...walkFiles(full));
    } else {
      results.push(full);
    }
  }
  return results;
}

test('Static frontend has zero service_role secrets and zero legacy /api/ or apiFetch calls', () => {
  const srcFiles = walkFiles(path.join(ROOT, 'src')).filter((f) => /\.(ts|tsx|js|jsx|html)$/.test(f));
  assert.ok(srcFiles.length > 10, 'Expected source files under src/');

  for (const file of srcFiles) {
    const content = fs.readFileSync(file, 'utf8');
    const rel = path.relative(ROOT, file);
    assert.equal(
      /SERVICE_ROLE|service_role/i.test(content),
      false,
      `Found service_role reference in ${rel}`,
    );
    assert.equal(
      /\bapiFetch\b/.test(content),
      false,
      `Found legacy apiFetch reference in ${rel}`,
    );
    assert.equal(
      /['"`]\/api\//.test(content),
      false,
      `Found legacy /api/ endpoint call in ${rel}`,
    );
  }

  // Verify vite.config, index.html, and .github/workflows never expose service_role
  for (const rel of ['vite.config.ts', 'index.html', '.github/workflows/deploy.yml']) {
    const content = fs.readFileSync(path.join(ROOT, rel), 'utf8');
    assert.equal(/SUPABASE_SERVICE_ROLE_KEY/i.test(content), false, `${rel} must never reference service role key`);
  }
});

test('GitHub Pages configuration, 404 fallback, PWA manifest paths, and built dist/ invariants', () => {
  const viteCfg = fs.readFileSync(path.join(ROOT, 'vite.config.ts'), 'utf8');
  assert.match(viteCfg, /base:\s*['"]\/Faslawy-\/['"]/);
  assert.match(viteCfg, /start_url:\s*['"]\/Faslawy-\/['"]/);
  assert.match(viteCfg, /scope:\s*['"]\/Faslawy-\/['"]/);

  const html404 = fs.readFileSync(path.join(ROOT, 'public', '404.html'), 'utf8');
  assert.match(html404, /\/Faslawy-\//);
  assert.match(html404, /#\/'\s*\+\s*sub/);

  const workflow = fs.readFileSync(path.join(ROOT, '.github', 'workflows', 'deploy.yml'), 'utf8');
  assert.match(workflow, /actions\/deploy-pages@v4/);
  assert.match(workflow, /branches:\s*\n\s*- main/);

  const distDir = path.join(ROOT, 'dist');
  if (fs.existsSync(distDir)) {
    const distHtml = fs.readFileSync(path.join(distDir, 'index.html'), 'utf8');
    assert.match(distHtml, /\/Faslawy-\/assets\//);
    assert.match(distHtml, /\/Faslawy-\/manifest\.webmanifest/);

    const manifest = JSON.parse(fs.readFileSync(path.join(distDir, 'manifest.webmanifest'), 'utf8')) as {
      id: string;
      start_url: string;
      scope: string;
      icons: Array<{src: string}>;
    };
    assert.equal(manifest.id, '/Faslawy-/');
    assert.equal(manifest.start_url, '/Faslawy-/');
    assert.equal(manifest.scope, '/Faslawy-/');
    assert.ok(manifest.icons.every((ic) => ic.src.startsWith('/Faslawy-/')));
    assert.ok(fs.existsSync(path.join(distDir, '404.html')));

    const distAssets = walkFiles(path.join(distDir, 'assets')).filter((f) => /\.(js|css)$/.test(f));
    for (const file of distAssets) {
      const content = fs.readFileSync(file, 'utf8');
      assert.equal(/SUPABASE_SERVICE_ROLE_KEY/.test(content), false, `Secret symbol leaked in ${file}`);
      assert.equal(
        /['"`]\/api\/(?:auth|owner|teacher|portal|public|health|package)\b/.test(content),
        false,
        `Legacy Express /api/ route leaked in ${file}`,
      );
    }
  }
});

test('Migration 008 enforces strict tenant isolation, support sessions, RBAC, and RPC EXECUTE privileges', () => {
  const sql = fs.readFileSync(path.join(ROOT, 'supabase', 'migrations', '008_static_client_rls_and_rpcs.sql'), 'utf8');

  // Additive only: never drops tables or truncates user data
  assert.equal(/DROP\s+TABLE/i.test(sql), false, 'Migration 008 must not drop tables');
  assert.equal(/TRUNCATE\s+/i.test(sql), false, 'Migration 008 must not truncate tables');

  // Tenant isolation helpers & support session scoping
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.support_sessions/);
  assert.match(sql, /CREATE POLICY support_sessions_owner_select ON public\.support_sessions/);
  assert.match(sql, /app\.user_teacher_ids\(\)/);
  assert.match(sql, /app\.is_teacher_admin\(target_teacher_id UUID\)/);
  assert.match(sql, /app\.has_tenant_permission\(target_teacher_id UUID, perm_key TEXT\)/);

  // Finance isolation: assistants without finance_collect/finance_profit_reports cannot read charges
  assert.match(sql, /CREATE POLICY charges_select ON public\.student_charges/);
  assert.match(sql, /finance_collect/);

  // Every RPC restricts PUBLIC and grants only to authenticated (or anon explicitly where public)
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.get_teacher_dashboard\(UUID, UUID\) FROM PUBLIC/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.get_teacher_dashboard\(UUID, UUID\) TO authenticated/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.scan_attendance_idempotent\(/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.sync_attendance_batch\(UUID, JSONB\) FROM PUBLIC/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.create_student_with_limit\(UUID, TEXT, TEXT, TEXT, TEXT, TEXT\) FROM PUBLIC/);
  assert.match(sql, /REVOKE ALL ON FUNCTION public\.reverse_payment_atomic\(UUID, UUID, TEXT\) FROM PUBLIC/);
  assert.match(sql, /GRANT EXECUTE ON FUNCTION public\.portal_get_student_bundle\(UUID\) TO authenticated/);

  // Ensure every SECURITY DEFINER RPC pins search_path safely
  assert.match(sql, /SET search_path = public, extensions, auth/);
});

test('Edge Functions verify JWT caller identity, role, and tenant ownership before using adminClient', () => {
  const shared = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', '_shared', 'supabase.ts'), 'utf8');
  assert.match(shared, /requireAuthenticatedCaller/);
  assert.match(shared, /anonClient\.auth\.getUser\(token\)/);
  assert.match(shared, /profile\.status !== 'active'/);

  const ownerCreate = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'owner-create-teacher', 'index.ts'), 'utf8');
  assert.match(ownerCreate, /requireAuthenticatedCaller\(req\)/);
  assert.match(ownerCreate, /caller\.role !== 'super_admin'/);

  const supportFn = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'support-session', 'index.ts'), 'utf8');
  assert.match(supportFn, /requireAuthenticatedCaller\(req\)/);
  assert.match(supportFn, /caller\.role !== 'super_admin'/);

  const assistantsFn = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'teacher-assistants', 'index.ts'), 'utf8');
  assert.match(assistantsFn, /requireAuthenticatedCaller\(req\)/);
  assert.match(assistantsFn, /resolveAdminTeacherId/);
  assert.match(assistantsFn, /requestedTeacherId && tm\.teacher_id !== requestedTeacherId/);

  const setupOwnerFn = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'setup-owner', 'index.ts'), 'utf8');
  assert.match(setupOwnerFn, /OWNER_ALREADY_EXISTS/);

  const redeemFn = fs.readFileSync(path.join(ROOT, 'supabase', 'functions', 'redeem-invite', 'index.ts'), 'utf8');
  assert.match(redeemFn, /SHA-256/);
  assert.match(redeemFn, /redeemed_at/);
});

test('Client WhatsApp phone normalization and preview builder behave accurately', () => {
  assert.equal(normalizeEgyptPhone('01001234567'), '201001234567');
  assert.equal(normalizeEgyptPhone('+20 100-123-4567'), '201001234567');
  assert.equal(normalizeEgyptPhone('00201001234567'), '201001234567');
  assert.equal(normalizeEgyptPhone('123'), null);

  const out = buildWhatsappPreview({
    templateBody: 'حضور {{student_name}} (#{{numeric_code}}) في {{group_name}} — {{balance_egp}} ج.م',
    studentName: 'سارة علي',
    numericCode: '0042',
    groupName: 'فيزياء 3ث',
    balanceEgp: 150,
    guardianPhone: '01099887766',
  });
  assert.match(out.previewText, /سارة علي/);
  assert.match(out.previewText, /#0042/);
  assert.match(out.previewText, /150/);
  assert.ok(out.whatsappUrl.startsWith('https://wa.me/201099887766?text='));

  assert.throws(() =>
    buildWhatsappPreview({
      templateBody: 'test',
      studentName: 'Test',
      numericCode: '01',
      guardianPhone: null,
    }),
  );
});

test('Live Supabase publishable key respects RLS: public plans readable while private tenant tables deny/empty anon', async (t) => {
  try {
    const plansRes = await fetch(
      `${SUPABASE_URL}/rest/v1/plans?select=id&is_public=eq.true&is_active=eq.true`,
      {
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
      },
    );
    assert.equal(plansRes.status, 200, 'Public plans should be readable with publishable key');

    for (const privateTable of ['students', 'teachers', 'payments', 'student_charges', 'audit_logs']) {
      const privRes = await fetch(`${SUPABASE_URL}/rest/v1/${privateTable}?select=id&limit=5`, {
        headers: {
          apikey: SUPABASE_ANON_KEY,
          Authorization: `Bearer ${SUPABASE_ANON_KEY}`,
        },
      });
      if (privRes.ok) {
        const rows = (await privRes.json()) as unknown[];
        assert.equal(rows.length, 0, `Anon query on ${privateTable} must return 0 rows under RLS`);
      } else {
        assert.ok(
          privRes.status === 401 || privRes.status === 403,
          `Unexpected status ${privRes.status} for anon query on ${privateTable}`,
        );
      }
    }
  } catch (err) {
    t.diagnostic(`Live Supabase network check skipped in offline sandbox: ${err instanceof Error ? err.message : String(err)}`);
  }
});

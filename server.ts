import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import {createServer as createViteServer} from 'vite';
import {verifyCsrfForCookieAuth} from './server/auth.ts';
import {getDb} from './server/db.ts';
import {authRouter} from './server/routes/auth.ts';
import {ownerRouter} from './server/routes/owner.ts';
import {portalRouter} from './server/routes/portal.ts';
import {teacherRouter} from './server/routes/teacher.ts';
import {ensurePackageZipExists} from './server/packageBuilder.ts';
import {isSupabaseConfigured} from './server/supabaseAdmin.ts';

export async function createApp() {
  const app = express();
  app.set('trust proxy', 1);

  // Initialize database schema on startup
  getDb();
  // Ensure clean deliverable ZIP exists in public/ even after container restarts
  ensurePackageZipExists().catch(() => {
    // non-fatal during tests or read-only checks
  });

  app.use(express.json({limit: '3mb'}));
  app.use('/api', verifyCsrfForCookieAuth);

  // Direct ZIP download endpoints (bypass Vite SPA fallback)
  const handlePackageDownload = async (_req: express.Request, res: express.Response) => {
    try {
      const zipPath = await ensurePackageZipExists();
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Disposition', 'attachment; filename="faslawy-complete-package.zip"');
      res.setHeader('Cache-Control', 'no-store');
      res.sendFile(zipPath);
    } catch {
      res.status(500).json({error: 'PACKAGE_FAILED', message: 'تعذر تجهيز ملف الحزمة.'});
    }
  };
  app.get('/api/package/download', handlePackageDownload);
  app.get('/faslawy-complete-package.zip', handlePackageDownload);

  // Public read-only endpoints (plans published by Owner + health/capabilities)
  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      supabaseConfigured: isSupabaseConfigured(),
    });
  });

  app.get('/api/public/plans', (_req, res) => {
    const db = getDb();
    const plans = db
      .prepare(
        `SELECT id, name, description, price_egp_piastres, duration_days,
                max_students, max_groups, max_assistants, max_monthly_exams
         FROM plans
         WHERE is_public = 1 AND is_active = 1
         ORDER BY price_egp_piastres ASC`,
      )
      .all() as Array<Record<string, unknown>>;
    res.json({
      plans: plans.map((p) => ({
        ...p,
        price_egp: Number(p.price_egp_piastres) / 100,
      })),
    });
  });

  app.use('/api/auth', authRouter);
  app.use('/api/owner', ownerRouter);
  app.use('/api/teacher', teacherRouter);
  app.use('/api/portal', portalRouter);

  return app;
}

async function startServer() {
  const app = await createApp();
  const isProd = process.env.NODE_ENV === 'production';

  if (!isProd) {
    const vite = await createViteServer({
      server: {middlewareMode: true, hmr: false, ws: false},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      const indexFile = path.join(distDir, 'index.html');
      if (fs.existsSync(indexFile)) {
        res.sendFile(indexFile);
      } else {
        res.status(404).send('Build output not found.');
      }
    });
  }

  const port = Number(process.env.PORT || 3000);
  app.listen(port, '0.0.0.0', () => {
    console.log(`FASLAWY server listening on http://0.0.0.0:${port}`);
  });
}

// Only start HTTP listener when executed directly (allows test imports cleanly)
if (process.argv[1] && import.meta.url.endsWith(path.basename(process.argv[1]))) {
  startServer();
}

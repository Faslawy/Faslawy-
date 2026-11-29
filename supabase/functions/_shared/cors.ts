const ALLOWED_EXACT = new Set([
  'https://faslawy.github.io',
  'http://localhost:3000',
  'http://127.0.0.1:3000',
  'http://localhost:5173',
  'http://127.0.0.1:5173',
]);

function isAllowedOrigin(origin: string): boolean {
  if (ALLOWED_EXACT.has(origin)) return true;
  const custom = Deno.env.get('ALLOWED_ORIGIN');
  if (custom && origin === custom) return true;
  return /^https:\/\/[a-z0-9-]+\.(github\.io|run\.app)$/i.test(origin);
}

export function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin') || '';
  const allowOrigin = origin && isAllowedOrigin(origin) ? origin : 'https://faslawy.github.io';
  return {
    'Access-Control-Allow-Origin': allowOrigin,
    'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'GET, POST, PATCH, OPTIONS',
    Vary: 'Origin',
  };
}

export function jsonResponse(
  req: Request,
  body: unknown,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      ...getCorsHeaders(req),
      'Content-Type': 'application/json; charset=utf-8',
    },
  });
}

export function handleCorsPreflight(req: Request): Response | null {
  if (req.method === 'OPTIONS') {
    return new Response('ok', {status: 200, headers: getCorsHeaders(req)});
  }
  return null;
}

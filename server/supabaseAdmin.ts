import {createClient, type SupabaseClient} from '@supabase/supabase-js';

let cachedAdmin: SupabaseClient | null = null;

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.VITE_SUPABASE_URL &&
      process.env.VITE_SUPABASE_ANON_KEY &&
      process.env.SUPABASE_SERVICE_ROLE_KEY,
  );
}

export function getSupabaseConnectionSummary(): {
  configured: boolean;
  hasUrl: boolean;
  hasAnonKey: boolean;
  hasServiceRoleKey: boolean;
  activeStorageEngine: 'sqlite-local' | 'supabase-ready';
} {
  const hasUrl = Boolean(process.env.VITE_SUPABASE_URL?.trim());
  const hasAnonKey = Boolean(process.env.VITE_SUPABASE_ANON_KEY?.trim());
  const hasServiceRoleKey = Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY?.trim());
  const configured = hasUrl && hasAnonKey && hasServiceRoleKey;
  return {
    configured,
    hasUrl,
    hasAnonKey,
    hasServiceRoleKey,
    activeStorageEngine: configured ? 'supabase-ready' : 'sqlite-local',
  };
}

export function getSupabaseAdmin(): SupabaseClient | null {
  if (!isSupabaseConfigured()) return null;
  if (!cachedAdmin) {
    cachedAdmin = createClient(
      process.env.VITE_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      {
        auth: {
          autoRefreshToken: false,
          persistSession: false,
        },
      },
    );
  }
  return cachedAdmin;
}

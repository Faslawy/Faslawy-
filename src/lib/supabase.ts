import {createClient, type SupabaseClient} from '@supabase/supabase-js';

const viteEnv = (import.meta as {env?: Record<string, string | undefined>}).env;

export const SUPABASE_URL =
  viteEnv?.VITE_SUPABASE_URL?.trim() ||
  'https://tufztixzlobmmvofnoux.supabase.co';

export const SUPABASE_ANON_KEY =
  viteEnv?.VITE_SUPABASE_ANON_KEY?.trim() ||
  'sb_publishable_CNSqm12Pqq-xkM8ZnTwB0A_emGx7Tqa';

let browserClient: SupabaseClient | null = null;

export function isBrowserSupabaseEnabled(): boolean {
  return Boolean(SUPABASE_URL && SUPABASE_ANON_KEY);
}

export function getSupabaseClient(): SupabaseClient {
  if (!browserClient) {
    browserClient = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
      auth: {
        persistSession: true,
        autoRefreshToken: true,
        detectSessionInUrl: false,
      },
    });
  }
  return browserClient;
}

export function getSupabaseBrowser(): SupabaseClient | null {
  if (!isBrowserSupabaseEnabled()) return null;
  return getSupabaseClient();
}

import { supabase } from './lib/supabase';

const USER_ID_KEY = 'photomind-user-id';

let userId;
try {
  userId = localStorage.getItem(USER_ID_KEY);
  if (!userId) {
    userId = crypto.randomUUID();
    localStorage.setItem(USER_ID_KEY, userId);
  }
} catch {
  // Keep API calls available when browser storage is blocked.
  userId = crypto.randomUUID();
}

// All API requests share the same browser ID for private demo data.
export async function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  const { data: { session } } = await supabase.auth.getSession();
  if (session?.access_token) {
    headers.set('Authorization', `Bearer ${session.access_token}`);
    headers.delete('X-User-Id');
  } else {
    headers.set('X-User-Id', userId);
    headers.delete('Authorization');
  }
  const response = await fetch(url, { ...options, headers });
  if (response.status === 401) {
    const body = await response.clone().json().catch(() => ({}));
    if (body.detail === 'login_required') window.dispatchEvent(new CustomEvent('photomind:login-required'));
  }
  return response;
}

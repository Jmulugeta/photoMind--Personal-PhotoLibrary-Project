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
export function apiFetch(url, options = {}) {
  const headers = new Headers(options.headers || {});
  headers.set('X-User-Id', userId);
  return fetch(url, { ...options, headers });
}

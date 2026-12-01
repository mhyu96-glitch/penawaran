import { createClient } from '@supabase/supabase-js';

// ===========================================================================
// Konfigurasi Supabase — HANYA dari env build-time (K6, Tahap 1).
// ---------------------------------------------------------------------------
// - VITE_SUPABASE_URL dan VITE_SUPABASE_ANON_KEY dibaca dari file .env
//   (lihat .env.example). Tidak ada lagi fallback anon key hardcoded di kode,
//   dan tidak ada lagi override URL/key lewat localStorage
//   (borneo_backend_url / borneo_backend_key dihapus).
// - Jalur homelab TIDAK dihapus: bila backend adalah homelab, arahkan
//   VITE_SUPABASE_URL ke URL homelab itu secara eksplisit lewat env —
//   bukan lewat localStorage, supaya tidak ada pihak ketiga (XSS / akses
//   fisik ke browser) yang bisa mengalihkan seluruh trafik Supabase
//   termasuk auth ke server arbitrer.
// - Bila salah satu env kosong, aplikasi GAGAL CEPAT dengan pesan jelas
//   (lebih baik daripada diam-diam menembak origin sendiri sebagai
//   "URL Supabase" seperti perilaku lama via HOMELAB_LOCAL_URL).
// ===========================================================================
const SUPABASE_URL = import.meta.env.VITE_SUPABASE_URL as string | undefined;
const SUPABASE_ANON_KEY = import.meta.env.VITE_SUPABASE_ANON_KEY as string | undefined;

if (!SUPABASE_URL || !SUPABASE_ANON_KEY) {
  throw new Error(
    'Konfigurasi Supabase belum diatur: isi VITE_SUPABASE_URL dan ' +
      'VITE_SUPABASE_ANON_KEY di file .env (lihat .env.example). ' +
      'Aplikasi tidak memakai fallback key hardcoded maupun localStorage.'
  );
}

const RATE_LIMIT_UNTIL_KEY = 'quoteapp_auth_rate_limit_until_v4';

// --- Helper cooldown rate-limit (dipakai Login.tsx untuk countdown UI) ------
// Helper ini HANYA membaca/menulis penanda di sessionStorage untuk tampilan
// countdown di halaman login. Sejak Tahap 1, client.ts sendiri TIDAK LAGI
// mengatur cooldown ini (tidak ada lagi pemblokiran refresh / purge otomatis
// di customFetch); Login.tsx mengatur countdown-nya sendiri di state saat
// menerima error 429 dari GoTrue.
export function setAuthRateLimitCooldown(seconds = 60): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    sessionStorage.setItem(RATE_LIMIT_UNTIL_KEY, String(Date.now() + seconds * 1000));
  } catch {
    // ignore
  }
}

export function clearAuthRateLimitCooldown(): void {
  if (typeof window === 'undefined' || !window.sessionStorage) return;
  try {
    sessionStorage.removeItem(RATE_LIMIT_UNTIL_KEY);
  } catch {
    // ignore
  }
}

export function getAuthRateLimitRemainingSeconds(): number {
  if (typeof window === 'undefined' || !window.sessionStorage) return 0;
  try {
    const raw = sessionStorage.getItem(RATE_LIMIT_UNTIL_KEY);
    if (!raw) return 0;
    const until = Number(raw);
    if (isNaN(until) || until <= Date.now()) {
      sessionStorage.removeItem(RATE_LIMIT_UNTIL_KEY);
      return 0;
    }
    return Math.ceil((until - Date.now()) / 1000);
  } catch {
    return 0;
  }
}

/**
 * Hapus token auth Supabase dari storage browser. Hanya dipanggil eksplisit
 * dari UI (Login.tsx: tombol "Bersihkan Cache Sesi" dan saat error 429 saat
 * login) — TIDAK LAGI dipanggil otomatis oleh customFetch saat refresh gagal,
 * supaya kegagalan sesaat (429 / jaringan) tidak me-logout user diam-diam.
 * Keputusan sesi kedaluwarsa diserahkan ke GoTrue.
 */
export const purgeStaleAuthStorage = () => {
  if (typeof window === 'undefined') return;
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && (key.startsWith('sb-') || key.includes('supabase.auth.token'))) {
        keysToRemove.push(key);
      }
    }
    keysToRemove.forEach((k) => localStorage.removeItem(k));

    const sessionKeysToRemove: string[] = [];
    for (let i = 0; i < sessionStorage.length; i++) {
      const key = sessionStorage.key(i);
      if (key && (key.startsWith('sb-') || key.includes('supabase.auth.token'))) {
        sessionKeysToRemove.push(key);
      }
    }
    sessionKeysToRemove.forEach((k) => sessionStorage.removeItem(k));
  } catch (e) {
    console.warn('[Supabase Auth] Gagal membersihkan storage:', e);
  }
};

/**
 * Storage auth standar GoTrue (K7, Tahap 1).
 *
 * Sebelumnya adapter ini menulis ulang `expires_at` berdasarkan jam client
 * ("anchoring"), menghapus token legacy yang tampak kedaluwarsa, dan
 * menghapus token yang refresh-nya pernah gagal — sehingga token kedaluwarsa
 * bisa disajikan sebagai valid dan kegagalan refresh disembunyikan dari
 * GoTrue. Kini adapter ini hanya meneruskan ke localStorage apa adanya;
 * GoTrue yang memutuskan validitas sesi dari respons server.
 */
const safeAuthStorage = {
  getItem: (key: string): string | null => {
    if (typeof window === 'undefined' || !window.localStorage) return null;
    try {
      return window.localStorage.getItem(key);
    } catch {
      return null;
    }
  },
  setItem: (key: string, value: string): void => {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.setItem(key, value);
    } catch {
      // ignore storage write errors
    }
  },
  removeItem: (key: string): void => {
    if (typeof window === 'undefined' || !window.localStorage) return;
    try {
      window.localStorage.removeItem(key);
    } catch {
      // ignore
    }
  },
};

/**
 * Sequential mutex queue to serialize auth calls without deadlocks.
 * Respects acquireTimeout === 0 (used by GoTrueClient._autoRefreshTokenTick)
 * by skipping redundant ticks when the lock is already held.
 * (Dipertahankan dari kode lama — bukan bagian dari pemalsuan respons K7.)
 */
let lockQueue: Promise<unknown> = Promise.resolve();
let isLockBusy = false;

const safeAuthLock = async <R>(_name: string, acquireTimeout: number, fn: () => Promise<R>): Promise<R> => {
  if (acquireTimeout === 0 && isLockBusy) {
    throw Object.assign(new Error('Auth lock currently busy, skipping tick'), { isAcquireTimeout: true });
  }

  const current = lockQueue;
  let release: () => void = () => {};
  lockQueue = new Promise<void>((resolve) => {
    release = resolve;
  });

  const timeoutMs = acquireTimeout > 0 ? Math.min(acquireTimeout, 8000) : 8000;
  let timer: ReturnType<typeof setTimeout> | undefined;
  const timeoutPromise = new Promise<never>((_, reject) => {
    timer = setTimeout(
      () => reject(Object.assign(new Error('Auth lock timeout'), { isAcquireTimeout: true })),
      timeoutMs
    );
  });

  try {
    return await Promise.race([
      (async () => {
        try {
          await current;
        } catch {
          // Continue even if previous queue item encountered an error
        }
        isLockBusy = true;
        return await fn();
      })(),
      timeoutPromise,
    ]);
  } finally {
    isLockBusy = false;
    if (timer) clearTimeout(timer);
    release();
  }
};

/**
 * Custom fetch interceptor — disederhanakan (K7, Tahap 1).
 *
 * Yang DIHAPUS dari versi lama:
 * 1. Cache refresh 60 detik yang menyajikan ulang respons refresh tanpa
 *    memanggil server (lastRefreshedSessionData).
 * 2. Pemalsuan respons `400 invalid_grant` untuk refresh yang gagal / 429 /
 *    CORS / token yang "diketahui buruk" — kegagalan refresh kini
 *    diteruskan apa adanya (status + body asli dari server), dan error
 *    jaringan dilempar ke GoTrue, bukan diubah jadi 400 palsu.
 * 3. Penulisan ulang `expires_at` berdasarkan jam client
 *    (anchorSessionToClientClock) — dihapus di semua jalur.
 * 4. Purge storage otomatis + cooldown 60 detik saat refresh gagal.
 * 5. Cache `GET /auth/v1/user` (5 menit) yang menyajikan user tanpa
 *    memanggil server.
 *
 * Yang DIPERTAHANKAN: single-flight (dedup) untuk refresh_token bersamaan —
 * tetap memanggil server sekali, hanya mencegah badai request paralel.
 * Selain endpoint refresh, semua request diteruskan langsung ke fetch
 * standar tanpa intersepsi.
 */
let inFlightRefreshPromise: Promise<{ status: number; bodyText: string }> | null = null;

const customFetch: typeof fetch = async (input, init) => {
  const url = typeof input === 'string' ? input : input instanceof Request ? input.url : '';

  // Intercept Token Refresh: POST /auth/v1/token?grant_type=refresh_token
  // (single-flight saja — respons server diteruskan apa adanya.)
  if (url.includes('/auth/v1/token') && url.includes('grant_type=refresh_token')) {
    if (!inFlightRefreshPromise) {
      inFlightRefreshPromise = (async () => {
        const res = await fetch(input, init);
        // Teruskan status + body ASLI dari server (termasuk 400/401/429/500
        // yang sebenarnya) — jangan disintesis jadi invalid_grant palsu.
        const bodyText = await res.text();
        return { status: res.status, bodyText };
      })().finally(() => {
        inFlightRefreshPromise = null;
      });
    }

    const result = await inFlightRefreshPromise;
    return new Response(result.bodyText, {
      status: result.status,
      headers: { 'Content-Type': 'application/json' },
    });
  }

  return fetch(input, init);
};

export const supabase = createClient(SUPABASE_URL, SUPABASE_ANON_KEY, {
  auth: {
    persistSession: true,
    autoRefreshToken: true,
    detectSessionInUrl: true,
    storage: safeAuthStorage,
    lock: safeAuthLock,
  },
  global: {
    fetch: customFetch,
  },
});

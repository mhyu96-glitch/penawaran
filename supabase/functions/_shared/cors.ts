// CORS allowlist terpusat untuk semua Supabase Edge Function penawaran.
//
// Browser hanya diizinkan memanggil function dari origin yang terdaftar di
// ALLOWED_ORIGINS; origin lain tidak mendapat header
// Access-Control-Allow-Origin sehingga browser menolak responsnya. Request
// tanpa Origin (server-to-server, mis. webhook Midtrans/Telegram atau cron)
// tidak terpengaruh karena CORS hanya berlaku untuk browser.

export const ALLOWED_ORIGINS = [
  'https://borneoetam.com',
  'https://borneoetam.online',
  'https://penawaran.pages.dev',
  'https://quoteapp-glass.vercel.app',
  'http://localhost:8080',
  'http://localhost:5173',
]

export function getCorsHeaders(req: Request): Record<string, string> {
  const origin = req.headers.get('origin')
  const headers: Record<string, string> = {
    'Access-Control-Allow-Headers':
      'authorization, x-client-info, apikey, content-type',
    'Access-Control-Allow-Methods': 'POST, GET, OPTIONS',
    'Vary': 'Origin',
  }
  if (origin && ALLOWED_ORIGINS.includes(origin)) {
    headers['Access-Control-Allow-Origin'] = origin
  }
  return headers
}

export function handleCorsPreflight(req: Request): Response | null {
  if (req.method !== 'OPTIONS') return null
  return new Response(null, { headers: getCorsHeaders(req) })
}

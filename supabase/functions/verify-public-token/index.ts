import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts'

// Edge Function verify-public-token (Tahap 4, item 2).
//
// Memeriksa token link publik (?token=) untuk satu dokumen quote/invoice.
// Dipanggil halaman publik SEBELUM isi dokumen diambil/ditampilkan.
//
// Logika (jendela kompatibilitas — disengaja):
// - Bila dokumen BELUM punya baris token aktif sama sekali -> balas
//   { valid: true, legacy: true } (link UUID lama tetap jalan).
// - Bila ADA baris aktif -> valid hanya bila SHA-256(token) cocok dengan
//   salah satu token_hash aktif yang belum kedaluwarsa.
// - Token mentah TIDAK PERNAH disimpan; yang dibandingkan hanya hash-nya.
// - Respons selalu 200 { valid } untuk token yang diperiksa — tidak ada
//   perbedaan pesan antara "dokumen tidak ada" dan "token salah", supaya
//   tidak membocorkan keberadaan dokumen/token.
//
// CORS: memakai helper bersama `../_shared/cors.ts` (allowlist terpusat,
// tanpa '*'). Daftar origin yang diizinkan dikelola di file itu.
function jsonResponse(
  req: Request,
  body: Record<string, unknown>,
  status = 200,
): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  })
}

async function sha256Hex(input: string): Promise<string> {
  const digest = await crypto.subtle.digest(
    'SHA-256',
    new TextEncoder().encode(input),
  )
  return [...new Uint8Array(digest)]
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('')
}

// Perbandingan string waktu-konstan (menghindari kebocoran lewat timing).
function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false
  let diff = 0
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i)
  }
  return diff === 0
}

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight
  if (req.method !== 'POST') {
    return jsonResponse(req, { error: 'Method tidak diizinkan.' }, 405)
  }

  try {
    const body = await req.json().catch(() => null)
    const documentType = body?.document_type
    const documentId = body?.document_id
    const token = body?.token ?? null

    // Validasi input (pesan generik — tidak membocorkan keberadaan dokumen).
    if (documentType !== 'quote' && documentType !== 'invoice') {
      return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400)
    }
    if (typeof documentId !== 'string' || !UUID_RE.test(documentId)) {
      return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400)
    }
    if (token !== null && (typeof token !== 'string' || token.length === 0)) {
      return jsonResponse(req, { error: 'Permintaan tidak valid.' }, 400)
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '',
    )

    const { data: rows, error } = await supabaseAdmin
      .from('public_access_tokens')
      .select('token_hash, expires_at')
      .eq('document_type', documentType)
      .eq('document_id', documentId)
      .is('revoked_at', null)

    if (error) {
      // Jendela kompatibilitas: tabel belum ada (migrasi 20261202000004
      // belum diterapkan) atau DB error -> jangan blokir link lama.
      // Detail tetap di log server; client hanya mendapat legacy:true.
      console.error('verify-public-token: gagal membaca token:', error)
      return jsonResponse(req, { valid: true, legacy: true })
    }

    const now = Date.now()
    const active = (rows ?? []).filter((row) => {
      if (!row.expires_at) return true
      const t = Date.parse(row.expires_at as string)
      return !Number.isNaN(t) && t > now
    })

    // Tidak ada token aktif -> jendela kompatibilitas (link UUID lama jalan).
    if (active.length === 0) {
      return jsonResponse(req, { valid: true, legacy: true })
    }

    // Ada token aktif -> token wajib ada dan hash-nya cocok dengan salah satu.
    if (!token) {
      return jsonResponse(req, { valid: false })
    }
    const tokenHash = await sha256Hex(token)
    const match = active.some((row) =>
      timingSafeEqual(String(row.token_hash), tokenHash),
    )
    return jsonResponse(req, { valid: match })
  } catch (e) {
    // M3, Tahap 3: jangan kembalikan e.message mentah ke client.
    console.error('Edge function error:', e)
    return jsonResponse(req, { error: 'Terjadi kesalahan server.' }, 500)
  }
})

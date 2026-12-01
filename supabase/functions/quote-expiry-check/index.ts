import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts'

function jsonResponse(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  })
}

function jsonError(req: Request, message: string, status: number) {
  return jsonResponse(req, { error: message }, status)
}

// S2, Tahap 2 — cron wajib membawa secret. Scheduler harus mengirim header
// `Authorization: Bearer <CRON_SECRET>` atau `x-cron-secret: <CRON_SECRET>`,
// dengan CRON_SECRET disetel sebagai Supabase secret. Tanpa secret yang
// cocok -> 401. Bila CRON_SECRET belum disetel, function gagal tertutup (500).
function checkCronAuth(req: Request): 'ok' | 'not_configured' | 'unauthorized' {
  const secret = Deno.env.get('CRON_SECRET')
  if (!secret) {
    console.error('CRON_SECRET is not configured')
    return 'not_configured'
  }
  const auth = req.headers.get('authorization') ?? ''
  if (auth === `Bearer ${secret}`) return 'ok'
  if ((req.headers.get('x-cron-secret') ?? '') === secret) return 'ok'
  return 'unauthorized'
}

// Batas akhir hari (WITA, zona usaha di Kaltim) untuk valid_until berbentuk
// tanggal saja — sama seperti guard di update-quote-status (Tahap 0, K3).
function isQuoteExpired(validUntil: string | null): boolean {
  if (!validUntil) return false
  const raw = String(validUntil).trim()
  if (!raw) return false
  // 'YYYY-MM-DD' saja -> berlaku sampai akhir hari itu (23:59:59 WITA, UTC+8).
  const endOfDay = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T23:59:59+08:00`)
    : new Date(raw)
  if (Number.isNaN(endOfDay.getTime())) return false
  return endOfDay.getTime() < Date.now()
}

// Sisipkan notifikasi hanya yang belum ada (cocok user + link + pesan) —
// pemanggilan cron ganda/bersamaan tidak lagi menggandakan notifikasi.
async function insertNotificationsOnce(supabaseAdmin: any, notifications: Array<{ user_id: string; message: string; link: string }>) {
  if (notifications.length === 0) return 0
  const links = [...new Set(notifications.map((n) => n.link))]
  const { data: existing } = await supabaseAdmin
    .from('notifications')
    .select('user_id, link, message')
    .in('link', links)
  const seen = new Set((existing ?? []).map((n: any) => `${n.user_id}|${n.link}|${n.message}`))
  const fresh = notifications.filter((n) => !seen.has(`${n.user_id}|${n.link}|${n.message}`))
  if (fresh.length === 0) return 0
  const { error } = await supabaseAdmin.from('notifications').insert(fresh)
  if (error) throw error
  return fresh.length
}

// Fungsi ini dirancang untuk dijalankan sebagai cron job terjadwal (misalnya, sekali sehari).
Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  const auth = checkCronAuth(req)
  if (auth === 'not_configured') return jsonError(req, 'Terjadi kesalahan server.', 500)
  if (auth === 'unauthorized') return jsonError(req, 'Unauthorized.', 401)

  try {
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // 1. Temukan semua alur kerja aktif untuk penawaran yang akan kedaluwarsa
    const { data: workflows, error: workflowError } = await supabaseAdmin
      .from('workflows')
      .select('user_id')
      .eq('is_active', true)
      .eq('trigger_type', 'quote_expiring_3_days')
      .eq('action_type', 'send_internal_notification')

    if (workflowError) throw workflowError
    const userIds = (workflows ?? []).map((w: any) => w.user_id)

    // 2. Hitung tanggal target (3 hari dari sekarang)
    const today = new Date();
    const targetDate = new Date(today);
    targetDate.setDate(today.getDate() + 3);

    const targetDateStringStart = targetDate.toISOString().split('T')[0] + 'T00:00:00.000Z';
    const targetDateStringEnd = targetDate.toISOString().split('T')[0] + 'T23:59:59.999Z';

    // 3. Temukan semua penawaran yang akan kedaluwarsa pada tanggal target
    let expiringQuotes: any[] = []
    if (userIds.length > 0) {
      const { data: quotes, error: quotesError } = await supabaseAdmin
        .from('quotes')
        .select('id, user_id, quote_number, to_client')
        .in('user_id', userIds)
        .eq('status', 'Terkirim') // Hanya periksa penawaran yang terkirim
        .gte('valid_until', targetDateStringStart)
        .lte('valid_until', targetDateStringEnd)

      if (quotesError) throw quotesError
      expiringQuotes = quotes ?? []
    }

    // 4. Buat notifikasi untuk setiap penawaran yang akan kedaluwarsa
    //    (idempotent: tidak digandakan bila cron dipanggil ulang).
    const reminderNotifications = expiringQuotes.map((quote: any) => ({
      user_id: quote.user_id,
      message: `Penawaran #${quote.quote_number} untuk klien "${quote.to_client}" akan kedaluwarsa dalam 3 hari. Segera follow-up!`,
      link: `/quote/${quote.id}`,
    }))
    const remindersCreated = await insertNotificationsOnce(supabaseAdmin, reminderNotifications)

    // 5. S4 — penawaran yang SUDAH lewat valid_until benar-benar ditandai
    //    kedaluwarsa di DB, bukan cuma notifikasi.
    //
    //    Penanda yang dipakai: status baru 'Kedaluwarsa'. Sengaja TIDAK
    //    memakai 'Ditolak' — penawaran kedaluwarsa bukan penolakan klien,
    //    dan 'Ditolak'/'Diterima' adalah keputusan klien. Konsekuensi yang
    //    dicatat:
    //    - update-quote-status hanya mengizinkan perubahan dari status
    //      'Terkirim', jadi penawaran 'Kedaluwarsa' tidak bisa lagi
    //      diterima/ditolak lewat link publik (konsisten dengan guard
    //      kedaluwarsa Tahap 0).
    //    - Daftar penawaran (QuoteListSimple) menampilkan badge
    //      'Kedaluwarsa'; form DocumentGenerator memuat status ini di
    //      daftar pilihannya supaya tidak tampil kosong saat edit.
    //    - Bila kolom status di DB live punya CHECK constraint yang tidak
    //      memuat 'Kedaluwarsa', update di bawah gagal dan tercatat di log
    //      function — periksa constraint itu sebelum mengandalkan cron ini
    //      (DDL tabel quotes tidak ada di repo, jadi tidak bisa dipastikan
    //      dari kode saja).
    const { data: sentQuotes, error: sentError } = await supabaseAdmin
      .from('quotes')
      .select('id, user_id, quote_number, to_client, valid_until')
      .eq('status', 'Terkirim')
      .not('valid_until', 'is', null)

    if (sentError) throw sentError
    const expiredQuotes = (sentQuotes ?? []).filter((q: any) => isQuoteExpired(q.valid_until))

    let markedExpired = 0
    if (expiredQuotes.length > 0) {
      const expiredIds = expiredQuotes.map((q: any) => q.id)
      const { error: expireError } = await supabaseAdmin
        .from('quotes')
        .update({ status: 'Kedaluwarsa' })
        .in('id', expiredIds)
        .eq('status', 'Terkirim')
      if (expireError) throw expireError
      markedExpired = expiredQuotes.length

      const expiredNotifications = expiredQuotes.map((quote: any) => ({
        user_id: quote.user_id,
        message: `Penawaran #${quote.quote_number} untuk klien "${quote.to_client}" sudah kedaluwarsa.`,
        link: `/quote/${quote.id}`,
      }))
      await insertNotificationsOnce(supabaseAdmin, expiredNotifications)
    }

    return jsonResponse(req, {
      success: true,
      reminders_created: remindersCreated,
      marked_expired: markedExpired,
    })

  } catch (e) {
    // Jangan kembalikan e.message mentah ke client.
    console.error('Function error:', e)
    return jsonError(req, 'Terjadi kesalahan server.', 500)
  }
})

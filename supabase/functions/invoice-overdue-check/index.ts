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

// S2, Tahap 2 — cron wajib membawa secret. Scheduler (mis. Supabase pg_cron
// / cron-job.org) harus mengirim header `Authorization: Bearer <CRON_SECRET>`
// atau `x-cron-secret: <CRON_SECRET>`, dengan CRON_SECRET disetel sebagai
// Supabase secret. Tanpa secret yang cocok -> 401. Bila CRON_SECRET belum
// disetel sama sekali, function gagal tertutup (500) — bukan fail-open.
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

// This function is designed to be run as a scheduled cron job (e.g., once a day).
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

    // 1. Cari semua faktur yang sudah jatuh tempo (status Terkirim, due_date
    //    lewat) — untuk SEMUA user, bukan hanya yang punya workflow.
    const { data: overdueInvoices, error: invoicesError } = await supabaseAdmin
      .from('invoices')
      .select('id, user_id, invoice_number, to_client')
      .eq('status', 'Terkirim')
      .lt('due_date', new Date().toISOString())

    if (invoicesError) throw invoicesError
    if (!overdueInvoices || overdueInvoices.length === 0) {
      return jsonResponse(req, { success: true, marked_overdue: 0, notifications_created: 0 })
    }

    // 2. S4 — tulis status 'Jatuh Tempo' ke DB (bukan cuma notifikasi).
    //    Guard .eq('status', 'Terkirim') membuat update ini idempotent dan
    //    aman dari race dua cron bersamaan.
    const overdueIds = overdueInvoices.map((inv: any) => inv.id)
    const { error: statusError } = await supabaseAdmin
      .from('invoices')
      .update({ status: 'Jatuh Tempo' })
      .in('id', overdueIds)
      .eq('status', 'Terkirim')

    if (statusError) throw statusError

    // 3. Notifikasi hanya untuk user yang mengaktifkan workflow
    //    invoice_overdue (perilaku lama dipertahankan).
    const { data: workflows, error: workflowError } = await supabaseAdmin
      .from('workflows')
      .select('user_id')
      .eq('is_active', true)
      .eq('trigger_type', 'invoice_overdue')
      .eq('action_type', 'send_internal_notification')

    if (workflowError) throw workflowError
    const workflowUserIds = new Set((workflows ?? []).map((w: any) => w.user_id))

    const notificationsToInsert = overdueInvoices
      .filter((invoice: any) => workflowUserIds.has(invoice.user_id))
      .map((invoice: any) => ({
        user_id: invoice.user_id,
        message: `Faktur #${invoice.invoice_number} untuk klien "${invoice.to_client}" telah jatuh tempo. Segera follow-up!`,
        link: `/invoice/${invoice.id}`,
      }))

    const created = await insertNotificationsOnce(supabaseAdmin, notificationsToInsert)

    return jsonResponse(req, {
      success: true,
      marked_overdue: overdueInvoices.length,
      notifications_created: created,
    })

  } catch (e) {
    // Jangan kembalikan e.message mentah ke client.
    console.error('Function error:', e)
    return jsonError(req, 'Terjadi kesalahan server.', 500)
  }
})

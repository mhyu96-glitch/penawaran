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

// --- K-20: definisi "lewat tanggal" = lewat AKHIR hari WITA --------------
// Sama seperti isQuoteExpired di quote-expiry-check: due_date bertipe `date`
// (tanggal saja) berlaku sampai 23:59:59 WITA (UTC+8) di tanggal itu, bukan
// sampai tengah malam UTC. Dulu query memakai `.lt('due_date', now)` di
// Postgres sehingga faktur yang jatuh tempo HARI INI sudah dicap 'Jatuh
// Tempo' sejak cron jalan 09:00 WITA, padahal klien masih punya waktu
// sampai malam. Perbandingan dilakukan di sini (JS), bukan di query,
// supaya cast `date` < `timestamptz` Postgres tidak ikut campur.
function isInvoiceOverdue(dueDate: string | null): boolean {
  if (!dueDate) return false
  const raw = String(dueDate).trim()
  if (!raw) return false
  const endOfDay = /^\d{4}-\d{2}-\d{2}$/.test(raw)
    ? new Date(`${raw}T23:59:59+08:00`)
    : new Date(raw)
  if (Number.isNaN(endOfDay.getTime())) return false
  return endOfDay.getTime() < Date.now()
}

// --- K-7: rumus uang — port dari src/utils/invoicePayments.ts -----------
// (satu-satunya sumber kebenaran di web) + src/lib/utils.ts, supaya cron
// memakai angka yang sama dengan yang dilihat di InvoiceView.
// Pembayaran yang catatannya "Uang Muka (DP ...)" ADALAH penerimaan DP itu
// sendiri, jadi menjumlahkannya dengan down_payment_amount menghitung ganda
// (INV-2026-272: settled 10jt + DP 10jt = 20jt). DP yang sudah tercatat
// sebagai pembayaran tidak dihitung dua kali; DP yang belum tercatat tetap
// dihitung sebagai sudah dibayar.
function isDownPaymentNote(notes: string | null | undefined): boolean {
  if (!notes) return false
  return /\b(dp|down ?payment|uang muka)\b/i.test(notes)
}

function computeTotalPaid(
  payments: Array<{ amount: number | string; status: string; notes?: string | null }>,
  downPaymentAmount: number,
): number {
  let settledTotal = 0
  let dpPayments = 0
  for (const p of payments) {
    if (p.status !== 'Lunas') continue
    const amt = Number(p.amount) || 0
    settledTotal += amt
    if (isDownPaymentNote(p.notes)) dpPayments += amt
  }
  const effectiveDp = Math.max(0, (Number(downPaymentAmount) || 0) - dpPayments)
  return settledTotal + effectiveDp
}

// --- Subtotal tagihan — port dari src/lib/utils.ts -----------------------
// Item "unit bawaan toko" (partner_service: unit/material disediakan toko,
// unit_price 0 / non-tagihan) tidak masuk subtotal. Di mode standard item
// TIDAK PERNAH dianggap unit toko.
const STORE_UNIT_KEYWORDS = [
  'bawaan toko',
  'non-tagihan',
  'unit toko',
  'dari toko',
  'supply toko',
  'disediakan toko',
]

const STORE_UNIT_SECTION_KEYWORDS = [
  'disediakan',
  'toko',
  'non-tagihan',
  'bawaan',
  'material partner',
]

type BillableItemLike = {
  description?: string | null
  quantity?: number | string | null
  unit_price?: number | string | null
  is_store_unit?: boolean | null
}

function isStoreUnitItem(
  item: BillableItemLike,
  allItems: BillableItemLike[] | undefined,
  index: number,
  isPartnerService: boolean,
): boolean {
  if (Number(item.quantity) === 0) return false
  if (!isPartnerService) return false
  if (item.is_store_unit) return true
  const desc = (item.description || '').toLowerCase()
  if (STORE_UNIT_KEYWORDS.some((kw) => desc.includes(kw))) return true
  if (allItems) {
    for (let i = index - 1; i >= 0; i--) {
      if (Number(allItems[i].quantity) === 0) {
        const headerDesc = (allItems[i].description || '').toLowerCase()
        if (STORE_UNIT_SECTION_KEYWORDS.some((kw) => headerDesc.includes(kw))) {
          return true
        }
        break
      }
    }
  }
  return false
}

function calculateBillableSubtotal(items: BillableItemLike[], isPartnerService: boolean): number {
  return Math.round((items || [])
    .filter((item, index) => !isStoreUnitItem(item, items, index, isPartnerService))
    .reduce((acc, item) => acc + (Number(item.quantity) || 0) * (Number(item.unit_price) || 0), 0))
}

// Total tagihan = subtotal item yang ditagihkan - diskon + pajak
// (sama seperti calculateTotal di src/lib/utils.ts).
function computeInvoiceTotal(invoice: any): number {
  const isPartnerService = String(invoice.terms || '').includes('[CATEGORY:partner_service]')
  const subtotal = calculateBillableSubtotal(invoice.invoice_items ?? [], isPartnerService)
  return Math.round(subtotal - (Number(invoice.discount_amount) || 0) + (Number(invoice.tax_amount) || 0))
}

// Sisa tagihan tanpa hitung ganda DP.
function computeBalanceDue(invoice: any, payments: Array<{ amount: number | string; status: string; notes?: string | null }>): { balanceDue: number; totalPaid: number; total: number } {
  const total = computeInvoiceTotal(invoice)
  const totalPaid = computeTotalPaid(payments, Number(invoice.down_payment_amount) || 0)
  return { balanceDue: Math.max(0, total - totalPaid), totalPaid, total }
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

    // 1. Ambil semua faktur 'Terkirim' yang punya due_date, lalu saring
    //    "sudah lewat" di JS (K-20) — bukan `.lt('due_date', now)` di
    //    Postgres, yang membandingkan `date` dengan tengah malam UTC.
    const { data: sentInvoices, error: invoicesError } = await supabaseAdmin
      .from('invoices')
      .select('id, user_id, invoice_number, to_client, due_date, down_payment_amount, discount_amount, tax_amount, terms, invoice_items(quantity, unit_price, description)')
      .eq('status', 'Terkirim')
      .not('due_date', 'is', null)

    if (invoicesError) throw invoicesError
    const pastDueInvoices = (sentInvoices ?? []).filter((inv: any) => isInvoiceOverdue(inv.due_date))
    if (pastDueInvoices.length === 0) {
      return jsonResponse(req, { success: true, marked_overdue: 0, marked_paid: 0, notifications_created: 0 })
    }

    // 2. K-7 — periksa pembayaran + DP SEBELUM mencap apa pun. Faktur yang
    //    sudah lunas (sisa <= 0) TIDAK BOLEH dicap 'Jatuh Tempo', termasuk
    //    yang lunas penuh via DP saja tanpa satu pun payment row.
    const pastDueIds = pastDueInvoices.map((inv: any) => inv.id)
    const { data: payments, error: paymentsError } = await supabaseAdmin
      .from('payments')
      .select('invoice_id, amount, status, notes')
      .in('invoice_id', pastDueIds)

    if (paymentsError) throw paymentsError
    const paymentsByInvoice = new Map<string, any[]>()
    for (const p of payments ?? []) {
      const list = paymentsByInvoice.get(p.invoice_id) ?? []
      list.push(p)
      paymentsByInvoice.set(p.invoice_id, list)
    }

    const overdueIds: string[] = []
    const paidIds: string[] = []
    for (const inv of pastDueInvoices) {
      const { balanceDue, totalPaid } = computeBalanceDue(inv, paymentsByInvoice.get(inv.id) ?? [])
      if (balanceDue > 0) {
        overdueIds.push(inv.id)
      } else if (totalPaid > 0) {
        // Lunas penuh (via pembayaran dan/atau DP) — naikkan ke 'Lunas',
        // sama seperti efek promosi di InvoiceView (hanya Terkirim -> Lunas,
        // tidak pernah demosi). Faktur total Rp0 tanpa pembayaran dibiarkan.
        paidIds.push(inv.id)
      }
      // balanceDue <= 0 tapi totalPaid == 0 (mis. total Rp0): dibiarkan,
      // bukan Jatuh Tempo dan bukan Lunas.
    }

    // 3. S4 — tulis status ke DB. Guard .eq('status', 'Terkirim') membuat
    //    update ini idempotent dan aman dari race dua cron bersamaan.
    if (overdueIds.length > 0) {
      const { error: statusError } = await supabaseAdmin
        .from('invoices')
        .update({ status: 'Jatuh Tempo' })
        .in('id', overdueIds)
        .eq('status', 'Terkirim')
      if (statusError) throw statusError
    }
    if (paidIds.length > 0) {
      const { error: paidError } = await supabaseAdmin
        .from('invoices')
        .update({ status: 'Lunas' })
        .in('id', paidIds)
        .eq('status', 'Terkirim')
      if (paidError) throw paidError
    }

    // 4. Notifikasi hanya untuk yang benar-benar jatuh tempo (bukan yang
    //    lunas), dan hanya untuk user yang mengaktifkan workflow
    //    invoice_overdue (perilaku lama dipertahankan).
    const overdueInvoices = pastDueInvoices.filter((inv: any) => overdueIds.includes(inv.id))
    let created = 0
    if (overdueInvoices.length > 0) {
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

      created = await insertNotificationsOnce(supabaseAdmin, notificationsToInsert)
    }

    return jsonResponse(req, {
      success: true,
      marked_overdue: overdueIds.length,
      marked_paid: paidIds.length,
      notifications_created: created,
    })

  } catch (e) {
    // Jangan kembalikan e.message mentah ke client.
    console.error('Function error:', e)
    return jsonError(req, 'Terjadi kesalahan server.', 500)
  }
})

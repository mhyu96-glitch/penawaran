import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

import { getCorsHeaders } from '../_shared/cors.ts'

// Tahap 4, item 2 — gerbang token link publik (inline, semantik sama seperti
// Edge Function verify-public-token). Dipakai sebagai pertahanan lapis kedua
// di balik gerbang yang sama di PublicInvoiceView: bila faktur ini punya
// token aktif, `token` wajib cocok; bila belum punya token aktif, link UUID
// lama tetap jalan (jendela kompatibilitas). Bila tabel token belum ada
// (migrasi 20261202000004 belum diterapkan) atau query gagal, jangan blokir
// — kembalikan true (legacy) dan catat di log server. Token yang tidak
// cocok dibalas dengan 404 generik yang SAMA seperti faktur tidak ditemukan,
// supaya tidak membocorkan keberadaan faktur/token.
async function isPublicTokenValid(
  supabaseAdmin: ReturnType<typeof createClient>,
  invoiceId: string,
  token: unknown,
): Promise<boolean> {
  try {
    const { data: rows, error } = await supabaseAdmin
      .from('public_access_tokens')
      .select('token_hash, expires_at')
      .eq('document_type', 'invoice')
      .eq('document_id', invoiceId)
      .is('revoked_at', null)
    if (error) {
      console.error('get-public-invoice-details: gagal membaca token:', error)
      return true
    }
    const now = Date.now()
    const active = (rows ?? []).filter((row) => {
      if (!row.expires_at) return true
      const t = Date.parse(row.expires_at as string)
      return !Number.isNaN(t) && t > now
    })
    if (active.length === 0) return true
    if (typeof token !== 'string' || token.length === 0) return false
    const digest = await crypto.subtle.digest(
      'SHA-256',
      new TextEncoder().encode(token),
    )
    const tokenHash = [...new Uint8Array(digest)]
      .map((b) => b.toString(16).padStart(2, '0'))
      .join('')
    return active.some((row) => String(row.token_hash) === tokenHash)
  } catch (e) {
    console.error('get-public-invoice-details: error verifikasi token:', e)
    return true
  }
}

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req)
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const { invoiceId, token } = await req.json()
    if (!invoiceId) {
      return new Response(JSON.stringify({ error: 'invoiceId is required' }), {
        status: 400,
        headers: { ...corsHeaders, 'Content-Type': 'application/json' },
      })
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // K-2b — JANGAN select('*') mentah: invoice_items(*) ikut membawa
    // cost_price (HPP) dan payments(*) ikut membawa proof_url + id
    // Midtrans. Pilih kolom eksplisit: invoice_items TANPA cost_price;
    // payments hanya kolom yang ditampilkan halaman publik (id, jumlah,
    // tanggal, catatan, status) — tanpa proof_url, user_id, dan
    // midtrans_order_id / midtrans_transaction_id.
    const { data: invoice, error: invoiceError } = await supabaseAdmin
      .from('invoices')
      .select('id, user_id, quote_id, client_id, invoice_number, invoice_date, due_date, status, from_company, from_address, from_website, to_client, to_address, to_phone, terms, created_at, discount_amount, tax_amount, down_payment_amount, project_id, attachments, title, view_count, last_viewed_at, invoice_items(id, invoice_id, item_id, description, quantity, unit, unit_price), payments(id, invoice_id, amount, payment_date, notes, status, created_at)')
      .eq('id', invoiceId)
      .single()

    if (invoiceError || !invoice) {
        return new Response(JSON.stringify({ error: 'Invoice not found' }), {
            status: 404,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
    }

    // Tahap 4, item 2: token tidak cocok -> 404 generik yang sama seperti
    // faktur tidak ditemukan (jangan bocorkan keberadaan faktur/token).
    // Cek ini SEBELUM log aktivitas, supaya percobaan yang diblokir tidak
    // tercatat sebagai "dilihat".
    if (!(await isPublicTokenValid(supabaseAdmin, invoiceId, token))) {
        return new Response(JSON.stringify({ error: 'Invoice not found' }), {
            status: 404,
            headers: { ...corsHeaders, 'Content-Type': 'application/json' },
        })
    }

    // --- LOG ACTIVITY ---
    // Log bahwa faktur dilihat, tapi hindari spam log (opsional: bisa tambah logic debounce di sini)
    // Untuk sederhana, kita log setiap fetch publik
    await supabaseAdmin.from('document_activities').insert({
        user_id: invoice.user_id,
        invoice_id: invoiceId,
        activity_type: 'viewed',
        description: 'Faktur dilihat oleh klien (via tautan publik).'
    });
    // --------------------

    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('payment_instructions, custom_footer, show_quantity_column, show_unit_column, show_unit_price_column, company_phone, whatsapp_invoice_template, qris_url, midtrans_client_key, midtrans_is_production, signature_url')
      .eq('id', invoice.user_id)
      .single()

    const responsePayload = {
        ...invoice,
        payment_instructions: profile?.payment_instructions || 'Instruksi pembayaran belum diatur oleh penyedia jasa.',
        custom_footer: profile?.custom_footer || null,
        company_phone: profile?.company_phone || null,
        whatsapp_invoice_template: profile?.whatsapp_invoice_template || null,
        show_quantity_column: profile?.show_quantity_column ?? true,
        show_unit_column: profile?.show_unit_column ?? true,
        show_unit_price_column: profile?.show_unit_price_column ?? true,
        qris_url: profile?.qris_url || null,
        midtrans_client_key: profile?.midtrans_client_key || null,
        midtrans_is_production: profile?.midtrans_is_production || false,
        signature_url: profile?.signature_url || null,
    }

    return new Response(JSON.stringify(responsePayload), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (e) {
    // M3, Tahap 3: jangan kembalikan e.message mentah ke client (bisa
    // membocorkan detail internal seperti nama kolom/tabel). Detail tetap
    // di log server.
    console.error('Edge function error:', e)
    return new Response(JSON.stringify({ error: 'Terjadi kesalahan server.' }), {
      status: 500,
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  }
})
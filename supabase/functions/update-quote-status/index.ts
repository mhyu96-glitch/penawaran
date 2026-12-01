import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

import { getCorsHeaders } from '../_shared/cors.ts'

// Batas akhir hari (WITA, zona usaha di Kaltim) untuk valid_until berbentuk tanggal saja.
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

function jsonError(req: Request, message: string, status: number) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  })
}

function isUniqueViolation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === '23505') return true
  return /duplicate key value violates unique constraint/i.test(error.message ?? '')
}

// S5 — nomor faktur percobaan ulang dengan suffix unik yang besar.
function generateRetryInvoiceNumber(year: number): string {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'
  let suffix = ''
  const bytes = new Uint32Array(6)
  crypto.getRandomValues(bytes)
  for (let i = 0; i < 6; i++) suffix += chars[bytes[i] % chars.length]
  return `INV-${year}-${suffix}`
}

const MAX_NUMBER_RETRIES = 5

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req)

  // Handle CORS preflight request
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    let body: unknown
    try {
      body = await req.json()
    } catch {
      return jsonError(req, 'Body JSON tidak valid.', 400)
    }
    const { quoteId, status } = (body ?? {}) as { quoteId?: unknown; status?: unknown }

    // Validasi input: quoteId harus string tak kosong, status hanya dua nilai ini.
    if (typeof quoteId !== 'string' || !quoteId.trim()) {
      return jsonError(req, 'quoteId wajib diisi.', 400)
    }
    if (status !== 'Diterima' && status !== 'Ditolak') {
      return jsonError(req, 'Invalid status value', 400)
    }

    // Create a Supabase client with the service role key to bypass RLS
    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // Ambil quote dulu: perlu status & valid_until untuk guard transisi/kedaluwarsa.
    // CATATAN Tahap 0 (K3): function ini masih publik tanpa login — alur ini memang
    // dipakai klien via link publik. Token sekali pakai untuk link publik adalah
    // pekerjaan lanjutan (lihat FIX_LOG.md); guard di bawah hanya mencegah
    // penyalahgunaan status, bukan membuktikan identitas penelepon.
    const { data: existingQuote, error: fetchError } = await supabaseAdmin
      .from('quotes')
      .select('id, status, valid_until')
      .eq('id', quoteId.trim())
      .single()

    if (fetchError || !existingQuote) {
      console.error('Supabase error fetching quote:', fetchError)
      return jsonError(req, 'Quote not found', 404)
    }

    // Guard transisi: hanya penawaran berstatus 'Terkirim' yang boleh
    // diterima/ditolak. Mencegah 'Ditolak' dibalik jadi 'Diterima' (dan sebaliknya)
    // serta mencegah perubahan berulang pada quote yang sudah final.
    if (existingQuote.status !== 'Terkirim') {
      return jsonError(req, 
        `Penawaran sudah berstatus '${existingQuote.status}' dan tidak bisa diubah lagi.`,
        409,
      )
    }

    // Tolak quote yang sudah lewat valid_until.
    if (isQuoteExpired(existingQuote.valid_until ?? null)) {
      return jsonError(req, 'Penawaran sudah kedaluwarsa dan tidak bisa diterima/ditolak.', 410)
    }

    // Update quote status — .eq('status', 'Terkirim') sebagai penjaga race:
    // bila dua request bersamaan, hanya satu yang berhasil mengubah baris.
    const { data: quote, error: quoteError } = await supabaseAdmin
      .from('quotes')
      .update({ status: status })
      .eq('id', quoteId.trim())
      .eq('status', 'Terkirim')
      .select('*, quote_items(*)')
      .single()

    if (quoteError || !quote) {
      console.error('Supabase error updating quote:', quoteError)
      return jsonError(req, 'Gagal memperbarui status penawaran.', 500)
    }

    let createdInvoice = null

    // If accepted, automatically create an invoice if one does not exist
    if (status === 'Diterima') {
      const { data: existingInvoices } = await supabaseAdmin
        .from('invoices')
        .select('id, invoice_number')
        .eq('quote_id', quoteId.trim())
        .limit(1)

      if (existingInvoices && existingInvoices.length > 0) {
        createdInvoice = existingInvoices[0]
      } else {
        const year = new Date().getFullYear()
        const { data: latestInvoices } = await supabaseAdmin
          .from('invoices')
          .select('invoice_number')
          .eq('user_id', quote.user_id)
          .like('invoice_number', `INV-${year}-%`)
          .order('created_at', { ascending: false })
          .limit(1)

        let nextNumber = 1
        if (latestInvoices && latestInvoices.length > 0 && latestInvoices[0]?.invoice_number) {
          const parts = latestInvoices[0].invoice_number.split('-')
          const lastNum = parts[parts.length - 1]
          if (lastNum && !Number.isNaN(Number.parseInt(lastNum, 10))) {
            nextNumber = Number.parseInt(lastNum, 10) + 1
          }
        }
        const invoiceNumber = `INV-${year}-${String(nextNumber).padStart(3, '0')}`

        const newInvoicePayload: Record<string, any> = {
          user_id: quote.user_id,
          quote_id: quote.id,
          client_id: quote.client_id || null,
          project_id: quote.project_id || null,
          from_company: quote.from_company || '',
          from_address: quote.from_address || '',
          from_website: quote.from_website || '',
          to_client: quote.to_client || '',
          to_address: quote.to_address || '',
          to_phone: quote.to_phone || '',
          title: quote.title || `Faktur dari ${quote.quote_number || 'Penawaran'}`,
          discount_amount: quote.discount_amount || 0,
          tax_amount: quote.tax_amount || 0,
          terms: quote.terms || '',
          status: 'Draf',
          invoice_number: invoiceNumber,
          invoice_date: new Date().toISOString(),
          due_date: quote.valid_until || null,
          down_payment_amount: 0,
          attachments: quote.attachments || [],
        }

        // S5: bila nomor faktur bentrok (unique constraint 23505), generate
        // ulang nomor dengan suffix acak lalu coba lagi (maks. 5 percobaan).
        let insertedInvoice: any = null
        let invoiceInsertError: any = null
        for (let attempt = 0; attempt < MAX_NUMBER_RETRIES && !insertedInvoice; attempt++) {
          if (attempt > 0) {
            newInvoicePayload.invoice_number = generateRetryInvoiceNumber(year)
          }
          const res = await supabaseAdmin
            .from('invoices')
            .insert(newInvoicePayload)
            .select('id, invoice_number')
            .single()
          invoiceInsertError = res.error
          if (res.error) {
            if (isUniqueViolation(res.error)) continue
            break
          }
          insertedInvoice = res.data
        }

        if (invoiceInsertError) {
          console.error('Error auto-creating invoice from quote:', invoiceInsertError)
        } else if (insertedInvoice) {
          createdInvoice = insertedInvoice

          if (quote.quote_items && quote.quote_items.length > 0) {
            const itemsPayload = quote.quote_items.map((item: any) => ({
              invoice_id: insertedInvoice.id,
              item_id: item.item_id || null,
              description: item.description || '',
              quantity: Number(item.quantity) || 1,
              unit: item.unit || 'Unit',
              unit_price: Number(item.unit_price) || 0,
              cost_price: Number(item.cost_price) || 0,
            }))

            const { error: itemsError } = await supabaseAdmin
              .from('invoice_items')
              .insert(itemsPayload)

            if (itemsError) {
              console.error('Error inserting auto-created invoice items:', itemsError)
            }
          }
        }
      }
    }

    // Create a notification for the user
    const statusText = status === 'Diterima' ? 'menerima' : 'menolak'
    let message = `Klien "${quote.to_client}" telah ${statusText} penawaran #${quote.quote_number}.`
    let notificationLink = `/quote/${quoteId}`

    if (createdInvoice) {
      message += ` Faktur #${createdInvoice.invoice_number} telah otomatis dibuat.`
      notificationLink = `/invoice/${createdInvoice.id}`
    }

    await supabaseAdmin.from('notifications').insert({
      user_id: quote.user_id,
      message: message,
      link: notificationLink,
    })

    return new Response(JSON.stringify({ quote, invoice: createdInvoice }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })
  } catch (e: any) {
    // Jangan kembalikan e.message mentah ke client (bisa membocorkan detail internal).
    console.error('Function error:', e)
    return jsonError(req, 'Terjadi kesalahan server.', 500)
  }
})

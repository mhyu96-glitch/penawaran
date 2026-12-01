import { serve } from "https://deno.land/std@0.190.0/http/server.ts"
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

import { getCorsHeaders } from '../_shared/cors.ts'

const MAX_PROOF_SIZE_BYTES = 5 * 1024 * 1024 // 5 MB
const ALLOWED_PROOF_EXTENSIONS = new Set(['jpg', 'jpeg', 'png', 'pdf'])

// Sanitasi nama file bukti transfer: tolak path traversal & karakter pemisah path,
// batasi ekstensi ke gambar/PDF. Kembalikan nama aman atau null bila tidak valid.
function sanitizeProofFileName(rawName: string): string | null {
  if (!rawName || typeof rawName !== 'string') return null
  // Tolak pemisah path dan traversal apa pun sebelum basename.
  if (rawName.includes('/') || rawName.includes('\\') || rawName.includes('..')) return null
  const name = rawName.trim()
  if (!name || name.startsWith('.')) return null
  const dotIndex = name.lastIndexOf('.')
  if (dotIndex <= 0 || dotIndex === name.length - 1) return null
  const ext = name.slice(dotIndex + 1).toLowerCase()
  if (!ALLOWED_PROOF_EXTENSIONS.has(ext)) return null
  // Hanya huruf/angka/tanda hubung/garis bawah/titik yang diizinkan di nama file.
  const safeBase = name.slice(0, dotIndex).replace(/[^A-Za-z0-9_-]/g, '_')
  if (!safeBase) return null
  return `${safeBase}.${ext}`
}

function jsonError(req: Request, message: string, status: number) {
  return new Response(JSON.stringify({ error: message }), {
    status,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  })
}

serve(async (req) => {
  const corsHeaders = getCorsHeaders(req)
  if (req.method === 'OPTIONS') {
    return new Response('ok', { headers: corsHeaders })
  }

  try {
    let formData: FormData
    try {
      formData = await req.formData()
    } catch {
      return jsonError(req, 'Body form-data tidak valid.', 400)
    }
    const file = formData.get('proof') as File | null
    const invoiceId = formData.get('invoiceId') as string
    const amountRaw = formData.get('amount') as string
    const paymentDate = formData.get('paymentDate') as string
    const notes = formData.get('notes') as string

    if (!file || !invoiceId || !amountRaw || !paymentDate) {
      return jsonError(req, 'Data tidak lengkap.', 400)
    }

    if (typeof invoiceId !== 'string' || !invoiceId.trim()) {
      return jsonError(req, 'invoiceId tidak valid.', 400)
    }

    // Validasi jumlah: angka berhingga, > 0.
    const amount = parseFloat(amountRaw)
    if (!Number.isFinite(amount) || amount <= 0) {
      return jsonError(req, 'Jumlah pembayaran harus angka lebih dari 0.', 400)
    }

    // Validasi tanggal bayar: tanggal valid dan bukan tanggal di masa depan.
    const paidAt = new Date(paymentDate)
    if (Number.isNaN(paidAt.getTime())) {
      return jsonError(req, 'Tanggal pembayaran tidak valid.', 400)
    }
    const todayEnd = new Date()
    todayEnd.setHours(23, 59, 59, 999)
    if (paidAt.getTime() > todayEnd.getTime()) {
      return jsonError(req, 'Tanggal pembayaran tidak boleh di masa depan.', 400)
    }

    // Validasi file bukti: harus ada isi, ukuran maks 5 MB, nama & ekstensi aman.
    if (!(file instanceof File) || file.size <= 0) {
      return jsonError(req, 'File bukti pembayaran tidak valid.', 400)
    }
    if (file.size > MAX_PROOF_SIZE_BYTES) {
      return jsonError(req, 'Ukuran file bukti maksimal 5 MB.', 400)
    }
    const safeFileName = sanitizeProofFileName(file.name)
    if (!safeFileName) {
      return jsonError(req, 
        'Nama file tidak valid. Gunakan nama tanpa folder dan ekstensi jpg, jpeg, png, atau pdf.',
        400,
      )
    }

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // 1. Ambil invoice + item + pembayaran lunas untuk menghitung sisa tagihan.
    //    Jumlah yang dikonfirmasi tidak boleh melebihi sisa tagihan (termasuk DP).
    const { data: invoice, error: invoiceError } = await supabaseAdmin
      .from('invoices')
      .select('user_id, to_client, invoice_number, discount_amount, tax_amount, down_payment_amount, invoice_items(quantity, unit_price), payments(amount, status)')
      .eq('id', invoiceId.trim())
      .single()
    if (invoiceError || !invoice) {
      console.error('Supabase error fetching invoice:', invoiceError)
      return jsonError(req, 'Faktur tidak ditemukan.', 404)
    }

    const subtotal = (invoice.invoice_items || []).reduce(
      (acc: number, item: any) => acc + (Number(item.quantity) || 0) * (Number(item.unit_price) || 0),
      0,
    )
    const total = subtotal - (Number(invoice.discount_amount) || 0) + (Number(invoice.tax_amount) || 0)
    const settledPayments = (invoice.payments || [])
      .filter((p: any) => p.status === 'Lunas')
      .reduce((acc: number, p: any) => acc + (Number(p.amount) || 0), 0)
    const alreadyPaid = settledPayments + (Number(invoice.down_payment_amount) || 0)
    const balanceDue = Math.max(0, total - alreadyPaid)

    if (balanceDue <= 0) {
      return jsonError(req, 'Faktur ini sudah lunas.', 400)
    }
    // Toleransi Rp1 untuk pembulatan.
    if (amount > balanceDue + 1) {
      return jsonError(req, 'Jumlah pembayaran melebihi sisa tagihan faktur.', 400)
    }

    // 2. Unggah file ke Storage (nama file sudah disanitasi).
    const filePath = `${invoice.user_id}/${invoiceId.trim()}-${Date.now()}-${safeFileName}`
    const { error: uploadError } = await supabaseAdmin.storage
      .from('payment_proofs')
      .upload(filePath, file)
    if (uploadError) {
      console.error('Supabase storage upload error:', uploadError)
      return jsonError(req, 'Gagal mengunggah bukti pembayaran.', 500)
    }

    // 3. Dapatkan URL publik dari file yang diunggah
    const { data: urlData } = supabaseAdmin.storage
      .from('payment_proofs')
      .getPublicUrl(filePath)

    // 4. Masukkan catatan pembayaran ke database
    const paymentPayload = {
      invoice_id: invoiceId.trim(),
      user_id: invoice.user_id,
      amount,
      payment_date: paidAt.toISOString(),
      notes,
      proof_url: urlData.publicUrl,
      status: 'Pending',
    }
    const { error: insertError } = await supabaseAdmin.from('payments').insert(paymentPayload)
    if (insertError) {
      console.error('Supabase error inserting payment:', insertError)
      // Bukti sudah terunggah tapi baris payment gagal: jangan bocorkan detail DB.
      return jsonError(req, 'Gagal menyimpan konfirmasi pembayaran.', 500)
    }

    // 5. Create a notification for the user
    const message = `Klien "${invoice.to_client}" telah mengirimkan konfirmasi pembayaran untuk faktur #${invoice.invoice_number}.`;
    await supabaseAdmin.from('notifications').insert({
        user_id: invoice.user_id,
        message: message,
        link: `/invoice/${invoiceId.trim()}`
    });

    return new Response(JSON.stringify({ success: true }), {
      headers: { ...corsHeaders, 'Content-Type': 'application/json' },
    })

  } catch (e) {
    // Jangan kembalikan e.message mentah ke client (bisa membocorkan detail internal).
    console.error('Function error:', e)
    return jsonError(req, 'Terjadi kesalahan server.', 500)
  }
})

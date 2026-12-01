import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'
import { encodeToString } from "https://deno.land/std@0.190.0/encoding/hex.ts";

import { getCorsHeaders, handleCorsPreflight } from '../_shared/cors.ts'

// Toleransi selisih nominal (Rp) antara gross_amount Midtrans dengan sisa
// tagihan — menampung pembulatan Math.round di create-midtrans-transaction.
const AMOUNT_TOLERANCE_IDR = 1

function jsonResponse(req: Request, body: unknown, status = 200) {
  return new Response(JSON.stringify(body), {
    status,
    headers: { ...getCorsHeaders(req), 'Content-Type': 'application/json' },
  })
}

function jsonError(req: Request, message: string, status: number) {
  return jsonResponse(req, { error: message }, status)
}

// Sisipkan notifikasi hanya bila belum ada notifikasi yang sama persis
// (user + link + pesan) — mencegah spam bila Midtrans mengirim ulang webhook.
async function insertNotificationOnce(
  supabaseAdmin: any,
  notification: { user_id: string; message: string; link: string },
) {
  const { data: existing } = await supabaseAdmin
    .from('notifications')
    .select('id')
    .eq('user_id', notification.user_id)
    .eq('link', notification.link)
    .eq('message', notification.message)
    .limit(1)
  if (existing && existing.length > 0) return
  await supabaseAdmin.from('notifications').insert(notification)
}

Deno.serve(async (req) => {
  const preflight = handleCorsPreflight(req)
  if (preflight) return preflight

  try {
    let notification: Record<string, any>
    try {
      notification = await req.json()
    } catch {
      return jsonError(req, 'Body JSON tidak valid.', 400)
    }

    const {
      order_id,
      transaction_status,
      fraud_status,
      signature_key,
      gross_amount,
      status_code,
      transaction_id,
      custom_field1,
    } = notification ?? {}

    // S1, Tahap 2 — verifikasi signature DULU, sebelum query DB apa pun.
    // Request tanpa signature (termasuk "test notification" Midtrans) kini
    // ditolak 401, bukan lagi dibalas 200 "Webhook test successful".
    if (
      typeof signature_key !== 'string' || !signature_key ||
      typeof order_id !== 'string' || !order_id ||
      typeof status_code === 'undefined' ||
      typeof gross_amount === 'undefined'
    ) {
      return jsonError(req, 'Signature tidak valid.', 401)
    }

    // Server key hanya dari Supabase secret (S6, Tahap 1).
    const midtransServerKey = Deno.env.get('MIDTRANS_SERVER_KEY')
    if (!midtransServerKey) {
      console.error('MIDTRANS_SERVER_KEY is not configured')
      return jsonError(req, 'Terjadi kesalahan server.', 500)
    }

    // Midtrans memakai SHA-512(order_id + status_code + gross_amount + server_key).
    const signatureBuffer = await crypto.subtle.digest(
      "SHA-512",
      new TextEncoder().encode(order_id + status_code + gross_amount + midtransServerKey),
    );
    const hash = encodeToString(new Uint8Array(signatureBuffer))

    if (hash !== signature_key) {
      console.error(`Invalid Midtrans signature for order ${order_id}`)
      return jsonError(req, 'Signature tidak valid.', 401)
    }

    const invoiceId = custom_field1 || order_id

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    );

    // 1. Ambil invoice untuk mendapatkan user_id + total/sisa tagihan.
    //    payments(*) dipakai (bukan daftar kolom) supaya kolom baru
    //    midtrans_order_id / midtrans_transaction_id dari migrasi
    //    20261202000003 tetap terbaca, dan query tidak gagal bila migrasi
    //    itu belum diterapkan live.
    const { data: invoice } = await supabaseAdmin
      .from('invoices')
      .select('user_id, invoice_number, to_client, discount_amount, tax_amount, down_payment_amount, invoice_items(quantity, unit_price), payments(*)')
      .eq('id', invoiceId)
      .single();

    if (!invoice) {
        console.error(`Invoice with id ${invoiceId} not found.`);
        // Tetap 200 supaya Midtrans tidak mengulang notifikasi untuk
        // invoice yang memang tidak ada.
        return jsonResponse(req, { received: true, message: "Invoice not found" })
    }

    const subtotal = (invoice.invoice_items || []).reduce(
      (sum: number, item: any) => sum + Number(item.quantity || 0) * Number(item.unit_price || 0),
      0,
    );
    const invoiceTotal = subtotal - Number(invoice.discount_amount || 0) + Number(invoice.tax_amount || 0);
    const previousPayments = (invoice.payments || [])
      .filter((payment: any) => payment.status === 'Lunas')
      .reduce((sum: number, payment: any) => sum + Number(payment.amount || 0), 0);
    const balanceDue = Math.max(0, invoiceTotal - previousPayments - Number(invoice.down_payment_amount || 0));

    // 2. Status terminal non-sukses JANGAN didiamkan: beri tahu owner lewat
    //    notifikasi (tidak ada status faktur yang cocok untuk "pembayaran
    //    online gagal" — faktur tetap pada statusnya).
    if (transaction_status === 'expire' || transaction_status === 'cancel' || transaction_status === 'deny') {
      const label = transaction_status === 'expire'
        ? 'kedaluwarsa'
        : transaction_status === 'cancel' ? 'dibatalkan' : 'ditolak';
      await insertNotificationOnce(supabaseAdmin, {
        user_id: invoice.user_id,
        message: `Pembayaran online untuk faktur #${invoice.invoice_number} ${label} (Order ID: ${order_id}).`,
        link: `/invoice/${invoiceId}`,
      })
      return jsonResponse(req, { received: true, transaction_status })
    }

    // Status 'pending' (menunggu pembayaran) bukan apa-apa yang harus dicatat.
    const isSuccessful =
      transaction_status === 'settlement' ||
      (transaction_status === 'capture' && fraud_status === 'accept');

    if (!isSuccessful) {
      return jsonResponse(req, { received: true, transaction_status })
    }

    // 3. Dedup: cek payments yang sudah ada berdasarkan order_id +
    //    transaction_id. Cek notes hanya sebagai fallback untuk baris lama
    //    yang dibuat sebelum migrasi 20261202000003 (tanpa kolom baru).
    const duplicatePayment = (invoice.payments || []).some((payment: any) =>
      (payment.midtrans_order_id && payment.midtrans_order_id === order_id) ||
      (transaction_id && payment.midtrans_transaction_id && payment.midtrans_transaction_id === transaction_id) ||
      (typeof payment.notes === 'string' && payment.notes.includes(`Order ID: ${order_id}`))
    );

    if (duplicatePayment) {
      return jsonResponse(req, { received: true, duplicate: true })
    }

    // 4. Cek nominal terhadap sisa tagihan. Pembayaran settlement Rp berapa
    //    pun TIDAK lagi diterima: harus cocok dengan sisa tagihan dalam
    //    toleransi Rp1, dan tidak boleh melebihi sisa tagihan.
    const paymentAmount = Number.parseFloat(gross_amount);
    if (!Number.isFinite(paymentAmount) || paymentAmount <= 0) {
      console.error(`Invalid payment amount for order ${order_id}: ${gross_amount}`)
      return jsonResponse(req, { received: false, reason: 'invalid_amount' })
    }
    if (balanceDue <= 0) {
      // Faktur sudah lunas sebelum webhook ini tiba (mis. pembayaran manual
      // menyusul Snap) — jangan catat pembayaran ganda.
      console.error(`Invoice ${invoiceId} already paid; ignoring settlement for order ${order_id}`)
      return jsonResponse(req, { received: true, duplicate: true, reason: 'already_paid' })
    }
    if (paymentAmount > balanceDue + AMOUNT_TOLERANCE_IDR) {
      console.error(
        `Amount mismatch for order ${order_id}: gross_amount ${paymentAmount} > balance due ${balanceDue} (invoice ${invoiceId})`,
      )
      return jsonResponse(req, { received: false, reason: 'amount_mismatch' })
    }
    if (paymentAmount < balanceDue - AMOUNT_TOLERANCE_IDR) {
      // Settlement sebagian dari Snap yang dibuat untuk sisa penuh:
      // kemungkinan transaksi basi / nominal diubah. Tolak supaya tidak
      // tercatat sebagai pelunasan sebagian yang menyesatkan.
      console.error(
        `Amount mismatch for order ${order_id}: gross_amount ${paymentAmount} < balance due ${balanceDue} (invoice ${invoiceId})`,
      )
      return jsonResponse(req, { received: false, reason: 'amount_mismatch' })
    }

    // 5. Catat pembayaran. Bila migrasi 20261202000003 (kolom
    //    midtrans_order_id / midtrans_transaction_id + unique index) belum
    //    diterapkan live, insert pertama gagal PGRST204 dan diulang tanpa
    //    kolom baru — pembayaran tetap tercatat, dedup mengandalkan notes.
    const paymentPayload: Record<string, unknown> = {
      invoice_id: invoiceId,
      user_id: invoice.user_id,
      amount: paymentAmount,
      payment_date: new Date().toISOString(),
      notes: `Pembayaran online via Midtrans. Order ID: ${order_id}. Tipe: ${notification.payment_type}.`,
      status: 'Lunas',
      midtrans_order_id: order_id,
      midtrans_transaction_id: transaction_id ?? null,
    }
    let { error: paymentError } = await supabaseAdmin.from('payments').insert(paymentPayload);
    if (paymentError && (paymentError.code === 'PGRST204' || /midtrans_order_id|midtrans_transaction_id/i.test(paymentError.message ?? ''))) {
      const { midtrans_order_id: _droppedOrderId, midtrans_transaction_id: _droppedTxId, ...legacyPayload } = paymentPayload;
      console.error('Kolom midtrans_* belum ada di payments (migrasi 20261202000003 belum diterapkan); menyimpan tanpa kolom itu.');
      ({ error: paymentError } = await supabaseAdmin.from('payments').insert(legacyPayload));
    }
    if (paymentError) {
      // Race dua webhook bersamaan: unique index (invoice_id,
      // midtrans_order_id) menolak insert kedua — anggap duplikat.
      if (paymentError.code === '23505') {
        return jsonResponse(req, { received: true, duplicate: true })
      }
      throw paymentError
    }

    const cumulativePaid = previousPayments + Number(invoice.down_payment_amount || 0) + paymentAmount;

    if (cumulativePaid >= invoiceTotal - AMOUNT_TOLERANCE_IDR) {
      const { error: statusError } = await supabaseAdmin
        .from('invoices')
        .update({ status: 'Lunas' })
        .eq('id', invoiceId);
      if (statusError) throw statusError;
    }

    const message = `Pembayaran sebesar ${new Intl.NumberFormat('id-ID', { style: 'currency', currency: 'IDR' }).format(paymentAmount)} untuk faktur #${invoice.invoice_number} dari klien "${invoice.to_client}" telah berhasil.`;
    await insertNotificationOnce(supabaseAdmin, {
      user_id: invoice.user_id,
      message,
      link: `/invoice/${invoiceId}`,
    })

    return jsonResponse(req, { received: true })

  } catch (e) {
    // Jangan kembalikan e.message mentah ke client (bisa membocorkan
    // detail internal seperti nama kolom/tabel).
    console.error("Midtrans webhook error:", e);
    return jsonError(req, 'Terjadi kesalahan server.', 500)
  }
})

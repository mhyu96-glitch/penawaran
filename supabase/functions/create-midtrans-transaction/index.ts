import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.45.0'

import { getCorsHeaders } from '../_shared/cors.ts'

Deno.serve(async (req) => {
  const corsHeaders = getCorsHeaders(req)
  if (req.method === 'OPTIONS') {
    return new Response(null, { headers: corsHeaders })
  }

  try {
    const { invoiceId } = await req.json()
    if (!invoiceId) throw new Error('Invoice ID is required');

    const supabaseAdmin = createClient(
      Deno.env.get('SUPABASE_URL') ?? '',
      Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? ''
    )

    // 1. Ambil data invoice beserta data user pemilik invoice
    const { data: invoice, error } = await supabaseAdmin
      .from('invoices')
      .select('*, invoice_items(*), payments(amount, status), clients(email)')
      .eq('id', invoiceId)
      .single()

    if (error || !invoice) throw new Error('Invoice not found');

    // 2. Ambil mode produksi dari profil user pemilik invoice.
    //    Server key TIDAK lagi dibaca dari profiles (S6, Tahap 1) —
    //    satu-satunya sumber adalah Supabase secret MIDTRANS_SERVER_KEY.
    const { data: profile } = await supabaseAdmin
      .from('profiles')
      .select('midtrans_is_production')
      .eq('id', invoice.user_id)
      .single();

    // 3. Server Key hanya dari env (Supabase secrets). Tanpa fallback profil.
    const midtransServerKey = Deno.env.get('MIDTRANS_SERVER_KEY');
    const isProduction = profile?.midtrans_is_production ?? false;

    if (!midtransServerKey) throw new Error('Konfigurasi Midtrans (Server Key) belum diatur oleh pemilik faktur.');

    // 4. Hitung sisa tagihan, termasuk DP dan pembayaran yang sudah lunas.
    const subtotal = invoice.invoice_items.reduce((acc: number, item: any) => acc + item.quantity * item.unit_price, 0);
    const total = subtotal - (invoice.discount_amount || 0) + (invoice.tax_amount || 0);
    const settledPayments = (invoice.payments || [])
      .filter((payment: any) => payment.status === 'Lunas')
      .reduce((acc: number, payment: any) => acc + Number(payment.amount || 0), 0);
    const paidAmount = settledPayments + Number(invoice.down_payment_amount || 0);
    const balanceDue = Math.max(0, total - paidAmount);

    if (balanceDue <= 0) {
      throw new Error('Faktur ini sudah lunas.');
    }

    // 5. Tentukan URL API
    const midtransApiUrl = isProduction 
        ? 'https://app.midtrans.com/snap/v1/transactions'
        : 'https://app.sandbox.midtrans.com/snap/v1/transactions';

    const encodedKey = btoa(`${midtransServerKey}:`);

    const transactionPayload = {
      transaction_details: {
        order_id: `${invoice.id}-${Date.now()}`, // Unique order ID for each attempt
        gross_amount: Math.round(balanceDue),
      },
      customer_details: {
        first_name: invoice.to_client,
        email: invoice.clients?.email, // Get email from related client table
        phone: invoice.to_phone,
      },
      // Satu baris memastikan jumlah item selalu sama dengan gross_amount
      // setelah diskon, pajak, DP, dan pembayaran sebelumnya dihitung.
      item_details: [{
        id: invoice.id,
        price: Math.round(balanceDue),
        quantity: 1,
        name: `Sisa Faktur ${invoice.invoice_number}`.substring(0, 50),
      }],
      custom_field1: invoice.id, // Pass original invoice ID for webhook
    };

    const response = await fetch(midtransApiUrl, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'Accept': 'application/json',
        'Authorization': `Basic ${encodedKey}`,
      },
      body: JSON.stringify(transactionPayload),
    });

    if (!response.ok) {
      const errorBody = await response.json();
      console.error("Midtrans Error:", errorBody);
      // Kirim error yang lebih mudah dibaca
      throw new Error(errorBody.error_messages ? errorBody.error_messages.join(', ') : 'Gagal membuat transaksi Midtrans.');
    }

    const data = await response.json();

    return new Response(JSON.stringify({ token: data.token }), {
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

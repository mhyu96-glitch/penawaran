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

// S5 — nomor faktur rutin dengan suffix unik yang besar (timestamp base36 +
// angka acak), bukan lagi `INV-{tahun}-{1000..9999}-AUTO` (hanya 9.000
// kemungkinan per tahun). Dipakai ulang tiap percobaan bila bentrok.
function generateRecurringInvoiceNumber(year: number): string {
  const stamp = Date.now().toString(36).toUpperCase()
  const random = Math.floor(10 + Math.random() * 90)
  return `INV-${year}-${stamp}${random}-AUTO`
}

function isUniqueViolation(error: { code?: string; message?: string } | null | undefined): boolean {
  if (!error) return false
  if (error.code === '23505') return true
  return /duplicate key value violates unique constraint/i.test(error.message ?? '')
}

const MAX_NUMBER_RETRIES = 5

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

    const today = new Date().toISOString().split('T')[0];

    // 1. Cari profil recurring yang aktif dan harus jalan hari ini (atau sebelumnya jika terlewat)
    const { data: profiles, error: fetchError } = await supabaseAdmin
      .from('recurring_invoices')
      .select('*')
      .eq('status', 'active')
      .lte('next_run_date', today);

    if (fetchError) throw fetchError;
    if (!profiles || profiles.length === 0) {
      return jsonResponse(req, { message: "No recurring invoices to process today." })
    }

    const results = [];
    const failures = [];

    // 2. Proses setiap profil
    for (const profile of profiles) {
      const template = profile.template_data;

      // Hitung Next Run Date dulu — dipakai untuk klaim atomik di bawah.
      let nextDate = new Date(profile.next_run_date);
      if (profile.frequency === 'weekly') nextDate.setDate(nextDate.getDate() + 7);
      else if (profile.frequency === 'monthly') nextDate.setMonth(nextDate.getMonth() + 1);
      else if (profile.frequency === 'yearly') nextDate.setFullYear(nextDate.getFullYear() + 1);

      // Cek End Date
      let newStatus = 'active';
      if (profile.end_date && nextDate > new Date(profile.end_date)) {
        newStatus = 'completed';
      }
      const nextRunDateStr = nextDate.toISOString().split('T')[0];

      // S2 — klaim atomik: majukan next_run_date HANYA bila nilainya masih
      // sama seperti saat dibaca. Dua cron yang jalan bersamaan: hanya satu
      // yang berhasil mengklaim profil ini; yang lain mendapat 0 baris dan
      // melewatinya. Ini mencegah faktur ganda untuk periode yang sama.
      // Trade-off yang disadari: bila pembuatan faktur di bawah gagal
      // setelah klaim, periode itu terlewat (tidak diulang otomatis) —
      // kegagalan dicatat di `failures` respons + log, dan faktur bisa
      // dibuat manual. Faktur ganda dinilai lebih buruk daripada satu
      // periode terlewat.
      const { data: claimed, error: claimError } = await supabaseAdmin
        .from('recurring_invoices')
        .update({
          last_run_at: new Date().toISOString(),
          next_run_date: nextRunDateStr,
          status: newStatus,
        })
        .eq('id', profile.id)
        .eq('next_run_date', profile.next_run_date)
        .select('id');

      if (claimError) {
        console.error(`Failed to claim recurring profile ${profile.id}:`, claimError);
        failures.push({ profileId: profile.id, reason: 'claim_failed' });
        continue;
      }
      if (!claimed || claimed.length === 0) {
        // Sudah diklaim/diproses oleh cron lain yang berjalan bersamaan.
        continue;
      }

      // a. Buat Faktur Baru — dengan retry bila nomor bentrok (23505).
      const year = new Date().getFullYear();
      let newInvoice: any = null;
      let lastInsertError: any = null;
      for (let attempt = 0; attempt < MAX_NUMBER_RETRIES && !newInvoice; attempt++) {
        const invoiceNumber = generateRecurringInvoiceNumber(year);
        const { data, error: invError } = await supabaseAdmin
          .from('invoices')
          .insert({
            user_id: profile.user_id,
            client_id: profile.client_id,
            invoice_number: invoiceNumber,
            invoice_date: new Date().toISOString(), // Tanggal hari ini
            due_date: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000).toISOString(), // Default due +7 hari
            status: 'Draf', // Dibuat sebagai Draf dulu agar aman
            from_company: template.from_company,
            from_address: template.from_address,
            from_website: template.from_website,
            to_client: template.to_client,
            to_address: template.to_address,
            to_phone: template.to_phone,
            terms: template.terms,
            discount_amount: template.discount_amount || 0,
            tax_amount: template.tax_amount || 0,
            title: `[Rutin] ${template.title || 'Tagihan Berkala'}`,
          })
          .select()
          .single();

        if (invError) {
          lastInsertError = invError;
          if (isUniqueViolation(invError)) continue; // nomor bentrok: coba nomor baru
          break; // error lain: jangan retry membabi buta
        }
        newInvoice = data;
      }

      if (!newInvoice) {
        console.error(`Failed to create invoice for profile ${profile.id}:`, lastInsertError);
        failures.push({ profileId: profile.id, reason: 'invoice_insert_failed' });
        continue;
      }

      // b. Masukkan Item Faktur
      if (template.items && template.items.length > 0) {
        const itemsToInsert = template.items.map((item: any) => ({
          invoice_id: newInvoice.id,
          description: item.description,
          quantity: item.quantity,
          unit: item.unit,
          unit_price: item.unit_price,
          cost_price: item.cost_price,
          item_id: item.item_id || null // Link ke inventory jika ada
        }));

        await supabaseAdmin.from('invoice_items').insert(itemsToInsert);
      }

      // c. Kirim Notifikasi Internal (idempotent: cek link dulu — satu
      //    faktur hanya satu notifikasi).
      const notificationMessage = `Faktur rutin #${newInvoice.invoice_number} berhasil dibuat otomatis.`;
      const { data: existingNotif } = await supabaseAdmin
        .from('notifications')
        .select('id')
        .eq('user_id', profile.user_id)
        .eq('link', `/invoice/${newInvoice.id}`)
        .eq('message', notificationMessage)
        .limit(1);
      if (!existingNotif || existingNotif.length === 0) {
        await supabaseAdmin.from('notifications').insert({
          user_id: profile.user_id,
          message: notificationMessage,
          link: `/invoice/${newInvoice.id}`
        });
      }

      results.push({ profileId: profile.id, newInvoiceId: newInvoice.id });
    }

    return jsonResponse(req, { success: true, processed: results.length, details: results, failures })

  } catch (e) {
    // Jangan kembalikan e.message mentah ke client.
    console.error('Function error:', e)
    return jsonError(req, 'Terjadi kesalahan server.', 500)
  }
})

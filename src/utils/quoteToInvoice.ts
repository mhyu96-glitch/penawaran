import { supabase } from '@/integrations/supabase/client';
import { isUniqueViolation, generateInvoiceNumber, MAX_NUMBER_RETRIES } from '@/utils/documentNumbers';
import { toLocalDateString } from '@/lib/utils';
import { canAcceptQuote, isAcceptedQuoteStatus } from '@/utils/quoteStatus';

export { canAcceptQuote, isAcceptedQuoteStatus } from '@/utils/quoteStatus';

export interface ConvertQuoteToInvoiceOptions {
  quoteId: string;
  userId: string;
  autoUpdateStatus?: boolean;
  allowDuplicate?: boolean;
  downPaymentAmount?: number;
}

export interface ConvertQuoteToInvoiceResult {
  success: boolean;
  invoiceId?: string;
  invoiceNumber?: string;
  alreadyExisted?: boolean;
  error?: string;
}

const isMissingColumnError = (error: { message?: string } | null | undefined) =>
  Boolean(error?.message?.toLowerCase().includes('schema cache') && error.message.toLowerCase().includes('column'));

/**
 * Converts a Quote into an Invoice.
 * Copies client details, terms, discounts, taxes, and all quote items.
 */
export async function convertQuoteToInvoice({
  quoteId,
  userId,
  autoUpdateStatus = true,
  allowDuplicate = false,
  downPaymentAmount = 0,
}: ConvertQuoteToInvoiceOptions): Promise<ConvertQuoteToInvoiceResult> {
  try {
    // K-4: guard status di level util — hanya penawaran Terkirim yang boleh
    // diubah jadi Diterima / dibuatkan faktur. Penawaran Diterima yang sudah
    // punya faktur boleh dibuka lagi (idempotent); Draf, Ditolak, dan
    // Kedaluwarsa ditolak di sini supaya tidak bisa dihidupkan lewat UI
    // mana pun yang memakai util ini.
    const { data: quoteStatusRow } = await supabase
      .from('quotes')
      .select('status')
      .eq('id', quoteId)
      .single();
    const quoteStatus = quoteStatusRow?.status as string | undefined;
    if (!canAcceptQuote(quoteStatus) && !isAcceptedQuoteStatus(quoteStatus)) {
      return {
        success: false,
        error: `Penawaran berstatus ${quoteStatus || 'tidak diketahui'} tidak dapat dibuatkan faktur. Hanya penawaran Terkirim yang dapat diterima dan dibuatkan faktur.`,
      };
    }

    // 1. Check if an invoice already exists for this quote unless duplication is permitted
    if (!allowDuplicate) {
      const { data: existingInvoices } = await supabase
        .from('invoices')
        .select('id, invoice_number, invoice_items(id)')
        .eq('quote_id', quoteId)
        .order('created_at', { ascending: false })
        .limit(1);

      if (existingInvoices && existingInvoices.length > 0) {
        const existingInv = existingInvoices[0] as any;
        const existingItemsCount = existingInv.invoice_items?.length || 0;

        // Self-healing: if an invoice was previously created with 0 items, copy items from quote now
        if (existingItemsCount === 0) {
          const { data: quoteWithItems } = await supabase
            .from('quotes')
            .select('*, quote_items(*)')
            .eq('id', quoteId)
            .single();

          if (quoteWithItems?.quote_items && quoteWithItems.quote_items.length > 0) {
            const repairPayload = quoteWithItems.quote_items.map((item: any) => ({
              invoice_id: existingInv.id,
              item_id: item.item_id || null,
              description: item.description || '',
              quantity: Number(item.quantity) || 1,
              unit: item.unit || 'Unit',
              unit_price: Number(item.unit_price) || 0,
              cost_price: Number(item.cost_price) || 0,
            }));
            let repairRes = await supabase.from('invoice_items').insert(repairPayload);
            if (repairRes.error && repairPayload.some((it: any) => it.item_id)) {
              const fallback = repairPayload.map(({ item_id, ...rest }: any) => rest);
              await supabase.from('invoice_items').insert(fallback);
            }
          }
        }

        if (autoUpdateStatus && canAcceptQuote(quoteStatus)) {
          await supabase.from('quotes').update({ status: 'Diterima' }).eq('id', quoteId).in('status', ['Terkirim', 'sent']);
        }
        return {
          success: true,
          invoiceId: existingInv.id,
          invoiceNumber: existingInv.invoice_number,
          alreadyExisted: true,
        };
      }
    }

    // 2. Fetch the quote and its items
    const { data: quote, error: quoteError } = await supabase
      .from('quotes')
      .select('*, quote_items(*)')
      .eq('id', quoteId)
      .single();

    if (quoteError || !quote) {
      return {
        success: false,
        error: quoteError?.message || 'Penawaran tidak ditemukan.',
      };
    }

    // 3. Generate sequential invoice number (INV-YYYY-XXX)
    const year = new Date().getFullYear();
    const { data: latestInvoices, error: numberError } = await supabase
      .from('invoices')
      .select('invoice_number')
      .eq('user_id', userId)
      .like('invoice_number', `INV-${year}-%`)
      .order('created_at', { ascending: false })
      .limit(1);

    let nextNumber = 1;
    if (!numberError && latestInvoices && latestInvoices.length > 0 && latestInvoices[0]?.invoice_number) {
      const parts = latestInvoices[0].invoice_number.split('-');
      const lastNum = parts[parts.length - 1];
      if (lastNum && !Number.isNaN(Number.parseInt(lastNum, 10))) {
        nextNumber = Number.parseInt(lastNum, 10) + 1;
      }
    }
    const invoiceNumber = `INV-${year}-${String(nextNumber).padStart(3, '0')}`;

    // 4. Prepare invoice payload
    const newInvoicePayload: Record<string, any> = {
      user_id: userId,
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
      invoice_date: toLocalDateString(new Date()), // K-19: kolom date — string lokal, bukan ISO UTC
      due_date: quote.valid_until || null,
      down_payment_amount: downPaymentAmount || 0,
      attachments: quote.attachments || [],
    };

    // Payload tanpa kolom baru, dipakai bila schema cache belum mengenal
    // project_id / down_payment_amount (fallback lama, dipertahankan).
    const { project_id: _unusedProjectId, down_payment_amount: _unusedDp, ...compatiblePayload } = newInvoicePayload;

    let invoiceResult: { data: any; error: any } | null = null;
    let useCompatiblePayload = false;
    // S5: bila nomor faktur bentrok (unique constraint 23505), generate ulang
    // nomor dengan suffix acak lalu coba lagi (maks. 5 percobaan).
    for (let attempt = 0; attempt < MAX_NUMBER_RETRIES; attempt++) {
      const payload = useCompatiblePayload ? compatiblePayload : newInvoicePayload;
      invoiceResult = await supabase
        .from('invoices')
        .insert(payload)
        .select('id, invoice_number')
        .single();

      if (!invoiceResult.error) break;

      // Fallback if schema cache is missing newer columns
      if (isMissingColumnError(invoiceResult.error) && !useCompatiblePayload) {
        useCompatiblePayload = true;
        continue;
      }
      if (isUniqueViolation(invoiceResult.error)) {
        const freshNumber = generateInvoiceNumber(year);
        newInvoicePayload.invoice_number = freshNumber;
        compatiblePayload.invoice_number = freshNumber;
        continue;
      }
      break;
    }

    if (!invoiceResult || invoiceResult.error || !invoiceResult.data) {
      return {
        success: false,
        error: invoiceResult?.error?.message || 'Gagal menyimpan faktur baru.',
      };
    }

    const createdInvoice = invoiceResult.data;

    // 5. Copy quote items to invoice items
    if (quote.quote_items && quote.quote_items.length > 0) {
      const newInvoiceItemsPayload = quote.quote_items.map((item: any) => ({
        invoice_id: createdInvoice.id,
        item_id: item.item_id || null,
        description: item.description || '',
        quantity: Number(item.quantity) || 1,
        unit: item.unit || 'Unit',
        unit_price: Number(item.unit_price) || 0,
        cost_price: Number(item.cost_price) || 0,
      }));

      let itemsResult = await supabase
        .from('invoice_items')
        .insert(newInvoiceItemsPayload);

      // Robust fallback: if insert failed and payload includes item_id, retry without item_id
      if (itemsResult.error && newInvoiceItemsPayload.some((it: any) => it.item_id)) {
        console.warn('Retrying invoice items insert without item_id:', itemsResult.error);
        const compatibleItems = newInvoiceItemsPayload.map(({ item_id, ...item }: any) => item);
        itemsResult = await supabase
          .from('invoice_items')
          .insert(compatibleItems);
      }

      if (itemsResult.error) {
        // Rollback invoice creation on item error
        await supabase.from('invoices').delete().match({ id: createdInvoice.id });
        return {
          success: false,
          error: `Gagal menyalin item barang: ${itemsResult.error.message}`,
        };
      }
    }

    // 6. Automatically mark quote as 'Diterima' if specified
    // K-4: hanya dari Terkirim (race guard di DB — bila status sudah berubah,
    // update ini tidak menyentuh baris apa pun).
    if (autoUpdateStatus && canAcceptQuote(quoteStatus)) {
      await supabase
        .from('quotes')
        .update({ status: 'Diterima' })
        .eq('id', quote.id)
        .in('status', ['Terkirim', 'sent']);
    }

    return {
      success: true,
      invoiceId: createdInvoice.id,
      invoiceNumber: createdInvoice.invoice_number || invoiceNumber,
      alreadyExisted: false,
    };
  } catch (error: any) {
    console.error('Error converting quote to invoice:', error);
    return {
      success: false,
      error: error.message || 'Terjadi kesalahan tidak terduga saat memproses faktur.',
    };
  }
}


-- Migrasi Tahap 2 (S5): UNIQUE constraint untuk penomoran dokumen.
--
-- Alasan: nomor penawaran/faktur selama ini dihitung `count + 1` /
-- "nomor terakhir + 1" dari hasil query di kode aplikasi, tanpa lock dan
-- tanpa constraint — dua dokumen yang dibuat bersamaan bisa mendapat nomor
-- yang sama, dan tidak ada yang menolaknya di DB. Kode aplikasi kini
-- menangani bentrok dengan generate ulang nomor + retry bila insert
-- ditolak kode 23505 (DocumentGenerator, quoteToInvoice, QuoteView,
-- update-quote-status, process-recurring-invoices); constraint ini adalah
-- jaring pengaman di sisi DB supaya tabrakan tidak mungkin lolos diam-diam.
--
-- Perilaku blok DO di bawah:
-- - Bila constraint sudah ada, dilewati (idempotent, boleh dijalankan ulang).
-- - Bila masih ada nomor duplikat di data lama, constraint DILEWATI dan
--   hanya dicatat sebagai NOTICE — migrasi tidak gagal di tengah jalan.
--   Bersihkan dulu duplikatnya (cari dengan query di bawah), lalu jalankan
--   ulang file ini.
--
-- PENERAPAN LIVE MASIH BUTUH USER: file ini BELUM diterapkan ke database
-- live. Jalankan di Supabase SQL Editor / `supabase db push` pada project
-- live, lalu verifikasi:
--   select conname from pg_constraint
--   where conname in ('quotes_quote_number_unique', 'invoices_invoice_number_unique');
--
-- Cari duplikat sebelum menerapkan (bila ada baris, bersihkan dulu):
--   select quote_number, count(*) from public.quotes
--   where quote_number is not null group by quote_number having count(*) > 1;
--   select invoice_number, count(*) from public.invoices
--   where invoice_number is not null group by invoice_number having count(*) > 1;
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'quotes_quote_number_unique'
  ) then
    if exists (
      select quote_number from public.quotes
      where quote_number is not null
      group by quote_number having count(*) > 1
    ) then
      raise notice 'LEWATI quotes_quote_number_unique: masih ada quote_number duplikat di public.quotes. Bersihkan dulu, lalu jalankan ulang migrasi ini.';
    else
      alter table public.quotes
        add constraint quotes_quote_number_unique unique (quote_number);
    end if;
  end if;

  if not exists (
    select 1 from pg_constraint where conname = 'invoices_invoice_number_unique'
  ) then
    if exists (
      select invoice_number from public.invoices
      where invoice_number is not null
      group by invoice_number having count(*) > 1
    ) then
      raise notice 'LEWATI invoices_invoice_number_unique: masih ada invoice_number duplikat di public.invoices. Bersihkan dulu, lalu jalankan ulang migrasi ini.';
    else
      alter table public.invoices
        add constraint invoices_invoice_number_unique unique (invoice_number);
    end if;
  end if;
end $$;

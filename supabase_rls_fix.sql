-- =============================================================================
-- KEBIJAKAN RLS — QuoteApp / Borneo Etam CCTV & POS (revisi Tahap 0 / K2)
-- =============================================================================
-- Cara pakai: jalankan SELURUH file ini di Supabase Dashboard > SQL Editor pada
-- project yang aktif. File ini IDEMPOTENT: boleh dijalankan berulang kali
-- (DROP POLICY IF EXISTS sebelum CREATE POLICY, ENABLE RLS aman diulang).
--
-- PERINGATAN — file ini saja TIDAK membuat database live aman:
-- 1. Wajib diterapkan ke DB live, lalu diverifikasi:
--      select tablename, rowsecurity from pg_tables where schemaname = 'public';
--      select * from pg_policies where schemaname = 'public';
--    (lihat FIX_LOG.md Tahap 0 / K2 — masih butuh user.)
-- 2. Policy permissive di Postgres bersifat OR: satu policy USING (true) saja
--    sudah membatalkan semua policy owner-scoped di sampingnya. Karena itu
--    keempat policy publik USING (true) untuk quotes/quote_items/invoices/
--    invoice_items dari versi lama file ini DIHAPUS dan TIDAK dikembalikan.
-- 3. Akses publik yang tersisa di bawah ini dibuat sesempit mungkin dan diberi
--    komentar. Mitigasi penuh (link publik bertoken + kedaluwarsa) adalah K8,
--    pekerjaan Tahap 3 — bukan klaim di file ini.
-- =============================================================================

-- Kebijakan RLS untuk tabel 'profiles'
-- Pengguna dapat melihat profil mereka sendiri
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can view their own profile" ON public.profiles;
CREATE POLICY "Users can view their own profile" ON public.profiles FOR SELECT USING (auth.uid() = id);
-- Pengguna dapat membuat profil mereka sendiri (sebelumnya tidak ada policy INSERT)
DROP POLICY IF EXISTS "Users can create their own profile" ON public.profiles;
CREATE POLICY "Users can create their own profile" ON public.profiles FOR INSERT WITH CHECK (auth.uid() = id);
-- Pengguna dapat memperbarui profil mereka sendiri
DROP POLICY IF EXISTS "Users can update their own profile" ON public.profiles;
CREATE POLICY "Users can update their own profile" ON public.profiles FOR UPDATE USING (auth.uid() = id);
-- CATATAN: TIDAK ada policy anon untuk profiles. Halaman publik yang membaca
-- profiles langsung sebagai anon (PublicQuoteView) akan mendapat null dan jatuh
-- ke fallback — itu perilaku yang benar sampai halaman publik dipindah ke
-- Edge Function (pola get-public-invoice-details).

-- Kebijakan RLS untuk tabel 'clients'
ALTER TABLE public.clients ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create clients" ON public.clients;
CREATE POLICY "Users can create clients" ON public.clients FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own clients" ON public.clients;
CREATE POLICY "Users can view their own clients" ON public.clients FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own clients" ON public.clients;
CREATE POLICY "Users can update their own clients" ON public.clients FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own clients" ON public.clients;
CREATE POLICY "Users can delete their own clients" ON public.clients FOR DELETE USING (auth.uid() = user_id);

-- Kebijakan RLS untuk tabel 'items'
ALTER TABLE public.items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create items" ON public.items;
CREATE POLICY "Users can create items" ON public.items FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own items" ON public.items;
CREATE POLICY "Users can view their own items" ON public.items FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own items" ON public.items;
CREATE POLICY "Users can update their own items" ON public.items FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own items" ON public.items;
CREATE POLICY "Users can delete their own items" ON public.items FOR DELETE USING (auth.uid() = user_id);

-- Kebijakan RLS untuk tabel 'quotes'
ALTER TABLE public.quotes ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create quotes" ON public.quotes;
CREATE POLICY "Users can create quotes" ON public.quotes FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own quotes" ON public.quotes;
CREATE POLICY "Users can view their own quotes" ON public.quotes FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own quotes" ON public.quotes;
CREATE POLICY "Users can update their own quotes" ON public.quotes FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own quotes" ON public.quotes;
CREATE POLICY "Users can delete their own quotes" ON public.quotes FOR DELETE USING (auth.uid() = user_id);
-- DIHAPUS (K2): "Public view quotes" USING (true) — policy ini membuat SEMUA
-- penawaran (termasuk Draf, nama/alamat/telepon klien, harga) bisa dibaca anon.
-- Pengganti sesempit mungkin: anon hanya boleh membaca penawaran yang SUDAH
-- dibagikan ke klien (status Terkirim/Diterima). Draf tetap tertutup.
-- BATAS YANG DISADARI: ini tetap berarti siapa pun pemegang anon key bisa
-- membaca semua penawaran terkirim bila ia menebak/mendaftar UUID — RLS tidak
-- bisa membedakan "klien yang dituju" dari "orang asing" tanpa token akses.
-- Sampai PublicQuoteView dipindah ke Edge Function bertoken (K8 / Tahap 3),
-- penawaran Draf adalah yang bisa kita lindungi di lapisan ini.
DROP POLICY IF EXISTS "Public view quotes" ON public.quotes;
DROP POLICY IF EXISTS "Public view sent quotes" ON public.quotes;
CREATE POLICY "Public view sent quotes" ON public.quotes
  FOR SELECT TO anon USING (status IN ('Terkirim', 'Diterima'));

-- Kebijakan RLS untuk tabel 'quote_items'
ALTER TABLE public.quote_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create quote_items" ON public.quote_items;
CREATE POLICY "Users can create quote_items" ON public.quote_items FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM public.quotes WHERE quotes.id = quote_id AND quotes.user_id = auth.uid()));
DROP POLICY IF EXISTS "Users can view their own quote_items" ON public.quote_items;
CREATE POLICY "Users can view their own quote_items" ON public.quote_items FOR SELECT USING (EXISTS (SELECT 1 FROM public.quotes WHERE quotes.id = quote_id AND quotes.user_id = auth.uid()));
DROP POLICY IF EXISTS "Users can update their own quote_items" ON public.quote_items;
CREATE POLICY "Users can update their own quote_items" ON public.quote_items FOR UPDATE USING (EXISTS (SELECT 1 FROM public.quotes WHERE quotes.id = quote_id AND quotes.user_id = auth.uid()));
DROP POLICY IF EXISTS "Users can delete their own quote_items" ON public.quote_items;
CREATE POLICY "Users can delete their own quote_items" ON public.quote_items FOR DELETE USING (EXISTS (SELECT 1 FROM public.quotes WHERE quotes.id = quote_id AND quotes.user_id = auth.uid()));
-- DIHAPUS (K2): "Public view quote_items" USING (true). Pengganti: anon hanya
-- membaca item dari penawaran yang sudah dibagikan (status Terkirim/Diterima),
-- mengikuti policy quotes di atas. cost_price ikut terbaca — itu batas yang
-- disadari; mitigasi penuh butuh Edge Function yang menyaring kolom (K8).
DROP POLICY IF EXISTS "Public view quote_items" ON public.quote_items;
DROP POLICY IF EXISTS "Public view sent quote_items" ON public.quote_items;
CREATE POLICY "Public view sent quote_items" ON public.quote_items
  FOR SELECT TO anon USING (EXISTS (
    SELECT 1 FROM public.quotes
    WHERE quotes.id = quote_id AND quotes.status IN ('Terkirim', 'Diterima')
  ));

-- Kebijakan RLS untuk tabel 'invoices'
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create invoices" ON public.invoices;
CREATE POLICY "Users can create invoices" ON public.invoices FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own invoices" ON public.invoices;
CREATE POLICY "Users can view their own invoices" ON public.invoices FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own invoices" ON public.invoices;
CREATE POLICY "Users can update their own invoices" ON public.invoices FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own invoices" ON public.invoices;
CREATE POLICY "Users can delete their own invoices" ON public.invoices FOR DELETE USING (auth.uid() = user_id);
-- DIHAPUS (K2): "Public view invoices" USING (true). TIDAK diganti dengan policy
-- anon apa pun: halaman faktur publik sudah memakai Edge Function
-- get-public-invoice-details (service-role), jadi anon tidak butuh SELECT
-- langsung ke tabel ini.
DROP POLICY IF EXISTS "Public view invoices" ON public.invoices;

-- Kebijakan RLS untuk tabel 'invoice_items'
ALTER TABLE public.invoice_items ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create invoice_items" ON public.invoice_items;
CREATE POLICY "Users can create invoice_items" ON public.invoice_items FOR INSERT WITH CHECK (EXISTS (SELECT 1 FROM public.invoices WHERE invoices.id = invoice_id AND invoices.user_id = auth.uid()));
DROP POLICY IF EXISTS "Users can view their own invoice_items" ON public.invoice_items;
CREATE POLICY "Users can view their own invoice_items" ON public.invoice_items FOR SELECT USING (EXISTS (SELECT 1 FROM public.invoices WHERE invoices.id = invoice_id AND invoices.user_id = auth.uid()));
DROP POLICY IF EXISTS "Users can update their own invoice_items" ON public.invoice_items;
CREATE POLICY "Users can update their own invoice_items" ON public.invoice_items FOR UPDATE USING (EXISTS (SELECT 1 FROM public.invoices WHERE invoices.id = invoice_id AND invoices.user_id = auth.uid()));
DROP POLICY IF EXISTS "Users can delete their own invoice_items" ON public.invoice_items;
CREATE POLICY "Users can delete their own invoice_items" ON public.invoice_items FOR DELETE USING (EXISTS (SELECT 1 FROM public.invoices WHERE invoices.id = invoice_id AND invoices.user_id = auth.uid()));
-- DIHAPUS (K2): "Public view invoice_items" USING (true). TIDAK diganti:
-- item faktur publik dibaca lewat Edge Function get-public-invoice-details.
DROP POLICY IF EXISTS "Public view invoice_items" ON public.invoice_items;

-- Kebijakan RLS untuk tabel 'expenses'
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create expenses" ON public.expenses;
CREATE POLICY "Users can create expenses" ON public.expenses FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own expenses" ON public.expenses;
CREATE POLICY "Users can view their own expenses" ON public.expenses FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own expenses" ON public.expenses;
CREATE POLICY "Users can update their own expenses" ON public.expenses FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own expenses" ON public.expenses;
CREATE POLICY "Users can delete their own expenses" ON public.expenses FOR DELETE USING (auth.uid() = user_id);

-- Kebijakan RLS untuk tabel 'payments'
ALTER TABLE public.payments ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create payments" ON public.payments;
CREATE POLICY "Users can create payments" ON public.payments FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own payments" ON public.payments;
CREATE POLICY "Users can view their own payments" ON public.payments FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own payments" ON public.payments;
CREATE POLICY "Users can update their own payments" ON public.payments FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own payments" ON public.payments;
CREATE POLICY "Users can delete their own payments" ON public.payments FOR DELETE USING (auth.uid() = user_id);

-- Kebijakan RLS untuk tabel 'projects'
ALTER TABLE public.projects ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create projects" ON public.projects;
CREATE POLICY "Users can create projects" ON public.projects FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own projects" ON public.projects;
CREATE POLICY "Users can view their own projects" ON public.projects FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own projects" ON public.projects;
CREATE POLICY "Users can update their own projects" ON public.projects FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own projects" ON public.projects;
CREATE POLICY "Users can delete their own projects" ON public.projects FOR DELETE USING (auth.uid() = user_id);

-- Kebijakan RLS untuk tabel 'project_tasks'
ALTER TABLE public.project_tasks ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create project tasks" ON public.project_tasks;
CREATE POLICY "Users can create project tasks" ON public.project_tasks FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own project tasks" ON public.project_tasks;
CREATE POLICY "Users can view their own project tasks" ON public.project_tasks FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own project tasks" ON public.project_tasks;
CREATE POLICY "Users can update their own project tasks" ON public.project_tasks FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own project tasks" ON public.project_tasks;
CREATE POLICY "Users can delete their own project tasks" ON public.project_tasks FOR DELETE USING (auth.uid() = user_id);

-- Kebijakan RLS untuk tabel 'time_entries'
ALTER TABLE public.time_entries ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create time entries" ON public.time_entries;
CREATE POLICY "Users can create time entries" ON public.time_entries FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own time entries" ON public.time_entries;
CREATE POLICY "Users can view their own time entries" ON public.time_entries FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own time entries" ON public.time_entries;
CREATE POLICY "Users can update their own time entries" ON public.time_entries FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own time entries" ON public.time_entries;
CREATE POLICY "Users can delete their own time entries" ON public.time_entries FOR DELETE USING (auth.uid() = user_id);

-- Kebijakan RLS untuk tabel 'notifications'
ALTER TABLE public.notifications ENABLE ROW LEVEL SECURITY;
-- INSERT owner-scoped ditambahkan (sebelumnya tidak ada): cron/Edge Function
-- memakai service-role sehingga tidak terpengaruh policy ini.
DROP POLICY IF EXISTS "Users can create their own notifications" ON public.notifications;
CREATE POLICY "Users can create their own notifications" ON public.notifications FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own notifications" ON public.notifications;
CREATE POLICY "Users can view their own notifications" ON public.notifications FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own notifications" ON public.notifications;
CREATE POLICY "Users can update their own notifications" ON public.notifications FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own notifications" ON public.notifications;
CREATE POLICY "Users can delete their own notifications" ON public.notifications FOR DELETE USING (auth.uid() = user_id);

-- Kebijakan RLS untuk tabel 'workflows'
ALTER TABLE public.workflows ENABLE ROW LEVEL SECURITY;
DROP POLICY IF EXISTS "Users can create workflows" ON public.workflows;
CREATE POLICY "Users can create workflows" ON public.workflows FOR INSERT WITH CHECK (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can view their own workflows" ON public.workflows;
CREATE POLICY "Users can view their own workflows" ON public.workflows FOR SELECT USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can update their own workflows" ON public.workflows;
CREATE POLICY "Users can update their own workflows" ON public.workflows FOR UPDATE USING (auth.uid() = user_id);
DROP POLICY IF EXISTS "Users can delete their own workflows" ON public.workflows;
CREATE POLICY "Users can delete their own workflows" ON public.workflows FOR DELETE USING (auth.uid() = user_id);

-- =============================================================================
-- BELUM DICAKUP FILE INI (lanjutkan di tahap berikutnya, perlu verifikasi live):
-- Tabel tanpa policy di file ini: recurring_invoices, document_activities,
-- document_attachments, document_templates, bot_chat_history, cctv_installations
-- (cctv_installations punya policy sendiri di migrasi 20261106 + 20261202),
-- borneo_packages, telegram_pending_actions. Bila RLS aktif tanpa policy di
-- tabel-tabel itu, akses client akan DITOLAK total (fail-closed); bila RLS
-- belum aktif, tabel itu TERBUKA. Periksa pg_tables/pg_policies di DB live.
-- =============================================================================

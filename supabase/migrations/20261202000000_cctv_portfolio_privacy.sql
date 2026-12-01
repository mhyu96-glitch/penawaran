-- =============================================================================
-- TAHAP 0 / K14 — Privasi portofolio CCTV: instalasi baru default TIDAK publik,
-- dan kiriman survei publik (anon) tidak bisa mengatasnamakan owner atau
-- menyelipkan nomor seri / mempublikasikan diri sendiri.
--
-- File BARU — migrasi lama 20261106000000_cctv_pos_command_center.sql TIDAK diubah.
-- Idempotent: boleh dijalankan berulang kali.
--
-- PERINGATAN: jalankan file ini di Supabase Dashboard > SQL Editor, lalu
-- verifikasi dengan: select * from pg_policies where tablename = 'cctv_installations';
-- RLS live belum diverifikasi dari repo saja (lihat FIX_LOG.md Tahap 0 / K14).
-- =============================================================================

-- 1. Default is_public_portfolio: true -> false.
--    Instalasi baru TIDAK tampil di portofolio publik sampai owner sengaja
--    mengaktifkannya. (Sebelumnya: setiap instalasi baru otomatis terekspos
--    beserta nama/telepon/alamat/SN.)
ALTER TABLE public.cctv_installations
    ALTER COLUMN is_public_portfolio SET DEFAULT false;

-- 2. Ketatkan policy INSERT anon untuk kiriman survei publik.
--    DROP + CREATE ulang menggantikan policy lama yang satu-satunya syaratnya
--    progress = 0 (penyerang bebas mengisi user_id orang lain, sn_nvr/sn_hdd,
--    dan is_public_portfolio = true).
ALTER TABLE public.cctv_installations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Public can submit survey requests" ON public.cctv_installations;
CREATE POLICY "Public can submit survey requests"
    ON public.cctv_installations
    FOR INSERT
    TO anon, authenticated
    WITH CHECK (
        progress = 0
        -- Tidak boleh mengatasnamakan owner mana pun.
        AND user_id IS NULL
        -- Tidak boleh menyelipkan nomor seri perangkat.
        AND COALESCE(sn_nvr, '') = ''
        AND COALESCE(sn_hdd, '') = ''
        -- Tidak boleh mempublikasikan diri sendiri ke portofolio.
        AND is_public_portfolio = false
        -- Koordinat wajib berada di bbox longgar Kalimantan Timur + sekitarnya
        -- (lat -3..2.5, lng 113..120 — mencakup Samarinda, Balikpapan, IKN,
        -- Kukar, Bontang, Kutim, Paser, PPU, Kubar, Berau). Titik GPS survei
        -- legit selalu di dalam bbox ini; titik di luar Kaltim ditolak.
        AND latitude BETWEEN -3 AND 2.5
        AND longitude BETWEEN 113 AND 120
    );

-- BATAS YANG DISADARI (dicatat, bukan disembunyikan):
-- a. RLS tidak bisa membatasi PER KOLOM (mis. "anon boleh isi client_phone
--    tapi tidak boleh isi X") — yang bisa dilakukan policy hanyalah menolak
--    SELURUH baris bila kolom terlarang terisi. Itu yang dipakai di atas:
--    baris yang mengisi user_id/sn_nvr/sn_hdd/is_public_portfolio=true
--    DITOLAK utuh (bukan dibersihkan). Alternatif trigger yang memaksa null
--    tidak dipakai karena menolak lebih aman daripada diam-diam mengubah data.
-- b. latitude/longitude TIDAK BISA dipaksa null: kedua kolom itu NOT NULL
--    (survei butuh titik GPS), jadi yang dibatasi hanyalah wilayahnya (bbox).
--    Koordinat presisi dari GPS pemohon tetap tersimpan; penampil publik
--    mengandalkan fuzzy offset di toPublicPortfolioItem
--    (src/services/cctvCommandService.ts) — bukan policy ini.
-- c. Policy ini TIDAK menyentuh policy SELECT publik
--    ("Public can view public portfolio items", USING is_public_portfolio):
--    instalasi yang owner-nya sendiri tandai publik tetap menampilkan
--    client_name/client_phone/address_landmark/SN ke anon. Itu by-design
--    portofolio, tapi kini opt-in (default false) — owner wajib sadar saat
--    mengaktifkan. Penyaringan kolom (view khusus publik) adalah lanjutan K8.
-- d. Alur survei publik di aplikasi saat ini (submitPublicSurveyRequest)
--    menyimpan ke localStorage + WhatsApp dan HANYA insert ke Supabase bila
--    ada userId (owner login) — jadi pengetatan ini TIDAK merusak alur survei
--    yang berjalan. Bila suatu hari survei anon benar-benar insert ke
--    Supabase, payload-nya sudah sesuai CHECK ini (progress=0, tanpa
--    user_id, sn kosong, is_public_portfolio=false, GPS Kaltim).
-- e. Policy owner ("Users can manage own cctv_installations", FOR ALL,
--    auth.uid() = user_id) TIDAK diubah: owner tetap bisa insert/update
--    instalasinya sendiri termasuk SN dan is_public_portfolio=true.

import { ClientPortalQr } from './ClientPortalQr';

// Dokumen cetak "Premium Navy" v5 — dipakai di hasil CETAK (window.print) halaman
// Penawaran (QuoteView) dan Faktur (InvoiceView). Tampilan ini HANYA muncul saat
// print (hidden di layar); tampilannya disamakan dengan PDF bot (pdf.ts v5).
// Semua warna/ukuran diatur di src/globals.css (@media print, class .pd-*)
// karena CSS print global memaksa background putih — lihat globals.css.

export type PrintDocItem = {
  description: string;
  quantity: number;
  unit: string;
  unit_price: number;
  is_store_unit?: boolean;
};

export type PrintExtraTotal = {
  label: string;
  value: number;
  tone?: 'green' | 'muted';
};

export type PrintDocumentProps = {
  kind: 'quote' | 'invoice';
  /** Label dokumen, mis. 'QUOTATION' / 'INVOICE' (dirender dengan letter-spacing). */
  docLabel: string;
  /** Judul besar, mis. 'Surat Penawaran Harga' / 'Faktur Tagihan'. */
  title: string;
  subtitle: string;
  /** Teks pill status, mis. 'DITERIMA' / 'TERKIRIM' (ditampilkan uppercase). */
  status: string;
  docNumber: string;
  dateText: string;
  thirdMetaLabel: string; // 'Masa Berlaku' | 'Jatuh Tempo'
  thirdMetaValue: string; // '14 Hari Kalender' | '13 November 2026'
  toClient: string;
  toAddress?: string;
  toPhone?: string;
  items: PrintDocItem[];
  subtotal: number;
  discount: number;
  tax?: number;
  extraTotals?: PrintExtraTotal[]; // mis. DP Dibayar (faktur)
  totalLabel: string; // 'TOTAL' | 'SISA TAGIHAN'
  totalValue: number;
  /** Terbilang tanpa kata "rupiah" di akhir, huruf pertama sudah kapital. */
  terbilangText: string;
  /** Syarat & ketentuan, sudah dibersihkan dan tanpa nomor urut. */
  terms: string[];
  /** URL portal klien untuk QR (https://borneoetam.online/portal/<access_key>). */
  portalUrl: string;
  /** Gambar tanda tangan (data URI / URL). */
  signatureImg?: string;
  fromCompany: string;
  /** Baris tanggal tanda tangan, mis. 'Samarinda, 14 November 2026'. */
  dateLine: string;
};

const DEFAULT_TERMS = [
  'Seluruh unit kamera, NVR/DVR & Harddisk WD Purple bergaransi resmi 12 Bulan.',
  'Penarikan kabel rapi menggunakan pelindung pipa klem standar instalasi kelistrikan.',
  'Pembayaran DP 50% saat jadwal disepakati, pelunasan 50% setelah uji coba selesai.',
];

const rupiah = (n: number) => `Rp ${Math.round(Number(n) || 0).toLocaleString('id-ID')}`;

const STORE_UNIT_KEYWORDS = ['bawaan toko', 'non-tagihan', 'unit toko', 'dari toko', 'supply toko', 'disediakan toko'];

function isStoreUnitItem(item: PrintDocItem, index: number, allItems: PrintDocItem[]): boolean {
  if (Number(item.quantity) === 0) return false;
  if ((item as { is_store_unit?: boolean }).is_store_unit) return true;
  const desc = (item.description || '').toLowerCase();
  if (STORE_UNIT_KEYWORDS.some((k) => desc.includes(k))) return true;
  for (let i = index - 1; i >= 0; i--) {
    if (Number(allItems[i].quantity) === 0) {
      const headerDesc = (allItems[i].description || '').toLowerCase();
      if (headerDesc.includes('disediakan') || headerDesc.includes('toko') || headerDesc.includes('non-tagihan') || headerDesc.includes('bawaan') || headerDesc.includes('material partner')) {
        return true;
      }
      break;
    }
  }
  return false;
}

export function PrintDocument(props: PrintDocumentProps) {
  const {
    docLabel, title, subtitle, status, docNumber, dateText,
    thirdMetaLabel, thirdMetaValue, toClient, toAddress, toPhone,
    items, subtotal, discount, tax = 0, extraTotals = [],
    totalLabel, totalValue, terbilangText,
    portalUrl, signatureImg, fromCompany, dateLine,
  } = props;
  const terms = props.terms && props.terms.length > 0 ? props.terms : DEFAULT_TERMS;

  let counter = 0;
  const rows: JSX.Element[] = [];
  items.forEach((item, index) => {
    const isHeader = Number(item.quantity) === 0;
    if (isHeader) {
      rows.push(
        <tr key={`cat-${index}`} className="pd-cat">
          <td colSpan={5}>{item.description.replace(/^[-=_*~#\s]+/, '')}</td>
        </tr>,
      );
      return;
    }
    counter += 1;
    const isStoreUnit = isStoreUnitItem(item, index, items);
    const lineTotal = Number(item.quantity) * Number(item.unit_price);
    rows.push(
      <tr key={`row-${index}`}>
        <td className="pd-c pd-no">{String(counter).padStart(2, '0')}</td>
        <td className="pd-desc">{item.description}</td>
        <td className="pd-c pd-qty">{`${item.quantity} ${item.unit || ''}`.trim()}</td>
        <td className="pd-r pd-price">{isStoreUnit ? '-' : rupiah(item.unit_price)}</td>
        <td className="pd-r pd-amt">{isStoreUnit ? '-' : rupiah(lineTotal)}</td>
      </tr>,
    );
  });

  return (
    <div className="print-doc-v5 hidden print:block">
      {/* 1. Header navy + garis emas */}
      <div className="pd-header">
        <div className="pd-deco pd-deco-a" />
        <div className="pd-deco pd-deco-b" />
        <div className="pd-header-inner">
          <div className="pd-header-left">
            <div className="pd-gold-label">CCTV&nbsp;&nbsp;•&nbsp;&nbsp;Komputer Kasir&nbsp;&nbsp;•&nbsp;&nbsp;POS Solution</div>
            <div className="pd-brand">BORNEO ETAM</div>
            <div className="pd-tagline">Spesialis Pengadaan &amp; Instalasi CCTV HD/IP PoE serta Komputer Kasir POS</div>
          </div>
          <div className="pd-header-right">
            <div>WhatsApp&nbsp;&nbsp;0822-5131-4646</div>
            <div>Borneoetam.com</div>
            <div className="pd-city">Samarinda - Kalimantan Timur</div>
          </div>
        </div>
      </div>
      <div className="pd-gold-bar" />

      {/* 2. Judul + pill status */}
      <div className="pd-title-row">
        <div>
          <div className="pd-doc-label">{docLabel}</div>
          <div className="pd-doc-title">{title}</div>
          <div className="pd-doc-sub">{subtitle}</div>
        </div>
        <div className="pd-title-right">
          <span className="pd-pill">{(status || 'Draf').toUpperCase()}</span>
          <div className="pd-doc-no">No: {docNumber}</div>
        </div>
      </div>

      {/* 3. Kartu info */}
      <div className="pd-info-grid">
        <div className="pd-info-card">
          <div className="pd-accent pd-accent-blue" />
          <div className="pd-info-label">Ditujukan Kepada</div>
          <div className="pd-client-name">{toClient}</div>
          <div className="pd-info-line">Lokasi: {toAddress || '-'}</div>
          <div className="pd-info-line">Kontak/WhatsApp: {toPhone || '-'}</div>
        </div>
        <div className="pd-info-card">
          <div className="pd-accent pd-accent-navy" />
          <div className="pd-info-label">Detail Dokumen</div>
          <div className="pd-meta-row"><span className="pd-k">Nomor</span><span className="pd-v">{docNumber}</span></div>
          <div className="pd-meta-row"><span className="pd-k">Tanggal Terbit</span><span className="pd-v">{dateText}</span></div>
          <div className="pd-meta-row"><span className="pd-k">{thirdMetaLabel}</span><span className="pd-v">{thirdMetaValue}</span></div>
        </div>
      </div>

      {/* 4. Tabel item */}
      <table className="pd-table">
        <thead>
          <tr>
            <th className="pd-c pd-th-no">No</th>
            <th>Deskripsi Perangkat &amp; Layanan</th>
            <th className="pd-c">Qty / Sat</th>
            <th className="pd-r">Harga Satuan</th>
            <th className="pd-r">Jumlah Total</th>
          </tr>
        </thead>
        <tbody>{rows}</tbody>
      </table>

      {/* 5. Total */}
      <div className="pd-totals">
        <div className="pd-trow"><span>Subtotal</span><span className="pd-tv">{rupiah(subtotal)}</span></div>
        <div className="pd-trow"><span>Diskon</span><span className="pd-tv">{rupiah(discount)}</span></div>
        {tax > 0 && (
          <div className="pd-trow"><span>Pajak (PPN)</span><span className="pd-tv">{rupiah(tax)}</span></div>
        )}
        {extraTotals.map((et) => (
          <div key={et.label} className={`pd-trow${et.tone === 'green' ? ' pd-trow-green' : ''}`}>
            <span>{et.label}</span><span className="pd-tv">{rupiah(et.value)}</span>
          </div>
        ))}
        <div className="pd-tdiv" />
        <div className="pd-total-box">
          <span className="pd-total-label">{totalLabel}</span>
          <span className="pd-total-value">{rupiah(totalValue)}</span>
        </div>
      </div>
      <div className="pd-terbilang">Terbilang: {terbilangText} rupiah</div>

      {/* 6. Pembayaran + syarat */}
      <div className="pd-mid-grid">
        <div className="pd-pay-card">
          <div className="pd-pay-label">Pembayaran Resmi via Transfer Bank</div>
          <div className="pd-bank">Bank BCA (014)</div>
          <div className="pd-acc">5135400278</div>
          <div className="pd-acc-name">Atas Nama: Muhammad Wahyu</div>
          <div className="pd-badge">Garansi Resmi Hardware 12 Bulan Distributor</div>
        </div>
        <div className="pd-terms-wrap">
          <div className="pd-pay-label">Syarat &amp; Ketentuan Layanan</div>
          <ol className="pd-terms">
            {terms.map((t, i) => (
              <li key={i}><span className="pd-n">{i + 1}.</span><span>{t}</span></li>
            ))}
          </ol>
        </div>
      </div>

      {/* 7. QR portal klien + tanda tangan */}
      <div className="pd-bottom">
        <ClientPortalQr url={portalUrl} />
        <div className="pd-sign">
          <div>{dateLine}</div>
          <div>Hormat kami,</div>
          <div className="pd-sign-company">{fromCompany}</div>
          {signatureImg ? (
            <img className="pd-sign-img" src={signatureImg} alt="Tanda tangan" />
          ) : (
            <div className="pd-sign-spacer" />
          )}
          <div className="pd-sign-line">
            <div className="pd-sign-name">( Muhammad Wahyu )</div>
            <div className="pd-sign-role">Owner / Technical Lead</div>
          </div>
        </div>
      </div>

      {/* 8. Footer */}
      <div className="pd-footer">
        <span>Dokumen resmi diterbitkan secara sah melalui Borneo Etam AI Command Center.</span>
        <span>Halaman 1 dari 1</span>
      </div>
    </div>
  );
}

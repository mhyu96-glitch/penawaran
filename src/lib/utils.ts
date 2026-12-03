import { clsx, type ClassValue } from "clsx";
import { twMerge } from "tailwind-merge";
import { format, formatDistanceToNow, isBefore, isValid, parseISO, startOfDay } from "date-fns";
import { id as localeId } from 'date-fns/locale';

export function cn(...inputs: ClassValue[]) {
  return twMerge(clsx(inputs));
}

export const formatCurrency = (amount: number) => {
  return amount.toLocaleString('id-ID', {
    style: 'currency',
    currency: 'IDR',
    minimumFractionDigits: 0,
    maximumFractionDigits: 0,
  });
};

export const safeFormat = (dateStr: string | null | undefined, formatStr: string, fallback: string = 'N/A') => {
  if (!dateStr) return fallback;
  try {
    const date = new Date(dateStr);
    if (!isValid(date)) return 'Invalid Date';
    return format(date, formatStr, { locale: localeId });
  } catch (e) {
    return 'Error';
  }
};

export const safeFormatDistance = (dateStr: string | null | undefined, fallback: string = '-') => {
  if (!dateStr) return fallback;
  try {
    const date = new Date(dateStr);
    if (!isValid(date)) return fallback;
    return formatDistanceToNow(date, { addSuffix: true, locale: localeId });
  } catch (e) {
    return fallback;
  }
};

// --- Tanggal lokal YYYY-MM-DD untuk kolom `date` (K-19) ---------------------
// Kolom `date` murni (valid_until, due_date, payment_date, expense_date,
// start_date, invoice_date) TIDAK menyimpan jam. Mengirim
// `date.toISOString()` mengubah tanggal lokal WITA menjadi tanggal UTC —
// mis. 3 Des 2026 00:30 WITA jadi `2026-12-02T16:30:00Z` dan tersimpan
// sebagai 2 Des 2026. Helper ini memakai komponen tanggal LOKAL browser
// (zona waktu pengguna = WITA) sehingga tanggal yang dipilih di kalender
// tersimpan apa adanya. Hanya untuk nilai yang DIKIRIM ke DB; tampilan di
// layar tetap memakai safeFormat seperti biasa. `created_at` (timestamptz)
// TIDAK memakai helper ini — ISO timestamp tetap benar untuknya.
export function toLocalDateString(date: Date | string | null | undefined): string | undefined {
  if (!date) return undefined;
  const d = typeof date === 'string' ? new Date(date) : date;
  if (Number.isNaN(d.getTime())) return undefined;
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Financial Calculations
export const calculateItemTotal = (quantity: number, price: number) => {
  return (Number(quantity) || 0) * (Number(price) || 0);
};

export const calculateSubtotal = (items: { quantity: number; unit_price: number }[]) => {
  // M1, Tahap 3: bulatkan ke rupiah penuh — tanpa ini float 0.1×… bisa
  // selisih Rp1 antara subtotal dan tampilan formatCurrency (yang membulatkan).
  return Math.round(items.reduce((acc, item) => acc + calculateItemTotal(item.quantity, item.unit_price), 0));
};

export const calculateTotal = (subtotal: number, discount: number, tax: number) => {
  return Math.round(subtotal - (Number(discount) || 0) + (Number(tax) || 0));
};

// --- Normalisasi join Supabase "to-one" (K9/S19, Tahap 1) ------------------
// PostgREST mengembalikan join to-one (mis. clients(name) pada quotes)
// sebagai OBJEK tunggal, tapi tipe hasil query Supabase tanpa generic
// Database meng-infer-nya sebagai ARRAY — sehingga cast langsung ke tipe
// lokal (`as Quote[]`) gagal TS2352 dan, lebih penting, akses
// `row.clients.name` tanpa [0] bisa `undefined` di runtime bila bentuknya
// ternyata array. Normalisasi ini menerima kedua bentuk dan selalu
// mengembalikan objek tunggal (atau null bila kosong).
export function firstJoin<T>(value: T | T[] | null | undefined): T | null {
  if (Array.isArray(value)) return value[0] ?? null;
  return value ?? null;
}

// --- Item "unit bawaan toko" (K11, Tahap 0) ---------------------------------
// Item non-tagihan pada dokumen partner_service (jasa & akomodasi untuk toko /
// mitra): unit/material disediakan toko, harganya TIDAK boleh masuk subtotal /
// total yang ditagih. Satu-satunya sumber kebenaran deteksi ini — dipakai oleh
// DocumentGenerator (tampilan baris + subtotal), ProfitAnalysisCard, dan
// halaman view faktur/penawaran — supaya angka baris ('-') dan subtotal selalu
// konsisten. Di mode standard item TIDAK PERNAH dianggap unit toko.
// CATATAN: is_store_unit tidak tersimpan di DB (payload item di DocumentGenerator
// tidak memuatnya), jadi saat item dimuat ulang dari DB deteksi mengandalkan
// flag di state editor + kata kunci deskripsi + header seksi di atasnya.
export type StoreUnitItemLike = {
  description?: string | null;
  quantity?: number | string | null;
  unit_price?: number | string | null;
  is_store_unit?: boolean | null;
};

const STORE_UNIT_KEYWORDS = [
  'bawaan toko',
  'non-tagihan',
  'unit toko',
  'dari toko',
  'supply toko',
  'disediakan toko',
];

const STORE_UNIT_SECTION_KEYWORDS = [
  'disediakan',
  'toko',
  'non-tagihan',
  'bawaan',
  'material partner',
];

export function isStoreUnitItem(
  item: StoreUnitItemLike,
  allItems: StoreUnitItemLike[] | undefined,
  index: number,
  isPartnerService: boolean,
): boolean {
  // Header seksi (quantity 0) bukan item tagihan maupun unit toko.
  if (Number(item.quantity) === 0) return false;
  // Di mode standard / personal, item tidak pernah dianggap unit toko.
  if (!isPartnerService) return false;

  if (item.is_store_unit) return true;

  const desc = (item.description || '').toLowerCase();
  if (STORE_UNIT_KEYWORDS.some((kw) => desc.includes(kw))) return true;

  // Warisan dari header seksi di atasnya ("Disediakan Toko", dsb.).
  if (allItems) {
    for (let i = index - 1; i >= 0; i--) {
      if (Number(allItems[i].quantity) === 0) {
        const headerDesc = (allItems[i].description || '').toLowerCase();
        if (STORE_UNIT_SECTION_KEYWORDS.some((kw) => headerDesc.includes(kw))) {
          return true;
        }
        break;
      }
    }
  }

  return false;
}

// Subtotal HANYA dari item yang ditagihkan (tanpa unit bawaan toko).
export function calculateBillableSubtotal(
  items: StoreUnitItemLike[],
  isPartnerService: boolean,
): number {
  // M1, Tahap 3: sama seperti calculateSubtotal — bulatkan ke rupiah penuh.
  return Math.round((items || [])
    .filter((item, index) => !isStoreUnitItem(item, items, index, isPartnerService))
    .reduce((acc, item) => acc + calculateItemTotal(item.quantity as number, item.unit_price as number), 0));
}

export const getCleanTerms = (terms?: string | null): string => {
  if (!terms) return '';
  return terms.replace(/\[CATEGORY:[a-zA-Z0-9_-]+\]/g, '').trim();
};

// Status Helper
export const getStatusVariant = (status: string): "default" | "secondary" | "destructive" | "outline" => {
  const s = status || '';
  switch (s) {
    case 'Lunas':
    case 'Diterima':
    case 'Completed':
      return 'default'; // Usually Primary Color
    case 'Terkirim':
    case 'Ongoing':
    case 'Pending':
      return 'secondary'; // Usually Gray/Muted
    case 'Jatuh Tempo':
    case 'Ditolak':
      return 'destructive'; // Red
    case 'Draf':
    case 'Archived':
    default:
      return 'outline';
  }
};

export const isDateBeforeToday = (dateStr: string | null | undefined) => {
  if (!dateStr) return false;
  const date = dateStr.includes('T') ? new Date(dateStr) : parseISO(dateStr);
  return isValid(date) && isBefore(startOfDay(date), startOfDay(new Date()));
};

// Dot Thousand Separator Helpers for IDR Nominals (e.g. 1.000.000)
export const formatNumberWithDots = (val: number | string | null | undefined): string => {
  if (val === null || val === undefined || val === '') return '';
  if (typeof val === 'number') {
    if (isNaN(val)) return '';
    return Math.round(val).toLocaleString('id-ID');
  }
  const cleanStr = String(val).replace(/\./g, '').replace(/,/g, '.');
  const num = parseFloat(cleanStr);
  if (isNaN(num)) return '';
  return Math.round(num).toLocaleString('id-ID');
};

export const parseDotsToNumber = (val: string | number | null | undefined): number => {
  if (val === null || val === undefined || val === '') return 0;
  if (typeof val === 'number') return isNaN(val) ? 0 : val;
  const cleaned = String(val).replace(/\./g, '').replace(/,/g, '.');
  const num = parseFloat(cleaned);
  return isNaN(num) ? 0 : num;
};

// --- Masking data klien di halaman publik (K8, Tahap 3) ----------------------
// Link publik bisa diteruskan siapa saja, jadi telepon & alamat klien tidak
// boleh tampil lengkap. Telepon: 4 digit awal + **** + 4 digit akhir
// (mis. 0812****7890). Alamat: hanya 2 segmen terakhir (kecamatan/kota bila
// ada), bukan alamat lengkap. Alamat perusahaan (from_*) TIDAK dimasking —
// itu alamat usaha yang memang dipublikasikan.
export const maskPhoneNumber = (phone: string | null | undefined): string => {
  if (!phone) return '';
  const digits = phone.replace(/\D/g, '');
  if (digits.length <= 4) return '****';
  if (digits.length < 8) return `${digits.slice(0, 2)}****${digits.slice(-2)}`;
  return `${digits.slice(0, 4)}****${digits.slice(-4)}`;
};

export const maskAddress = (address: string | null | undefined): string => {
  if (!address) return '';
  const parts = address.split(',').map((p) => p.trim()).filter(Boolean);
  if (parts.length >= 2) return parts.slice(-2).join(', ');
  const single = parts[0] ?? '';
  // Satu segmen tanpa koma: tampilkan hanya bila tampak seperti nama kota
  // (tanpa angka & pendek); bila tidak, samarkan total.
  if (single && !/\d/.test(single) && single.length <= 30) return single;
  return 'Alamat disamarkan';
};

// Safe fallback for crypto.randomUUID in non-secure or older web environments
export const safeUUID = (): string => {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return 'uid-' + Date.now().toString(36) + '-' + Math.random().toString(36).substring(2, 9);
};


// Terbilang rupiah (Indonesia) — implementasi lokal, tanpa dependensi.
// Dipakai untuk baris "Terbilang: ..." di cetak dokumen (penawaran & faktur).
// Contoh: terbilang(21500000) -> "dua puluh satu juta lima ratus ribu"
//         terbilang(14000000) -> "empat belas juta"

const SATUAN = ['', 'satu', 'dua', 'tiga', 'empat', 'lima', 'enam', 'tujuh', 'delapan', 'sembilan'];

function spell(n: number): string {
  if (n < 10) return SATUAN[n];
  if (n === 10) return 'sepuluh';
  if (n === 11) return 'sebelas';
  if (n < 20) return `${SATUAN[n - 10]} belas`;
  if (n < 100) {
    const rest = n % 10;
    return `${SATUAN[Math.floor(n / 10)]} puluh${rest ? ` ${spell(rest)}` : ''}`;
  }
  if (n < 200) {
    const rest = n % 100;
    return `seratus${rest ? ` ${spell(rest)}` : ''}`;
  }
  if (n < 1000) {
    const rest = n % 100;
    return `${SATUAN[Math.floor(n / 100)]} ratus${rest ? ` ${spell(rest)}` : ''}`;
  }
  if (n < 2000) {
    const rest = n % 1000;
    return `seribu${rest ? ` ${spell(rest)}` : ''}`;
  }
  if (n < 1_000_000) {
    const rest = n % 1000;
    return `${spell(Math.floor(n / 1000))} ribu${rest ? ` ${spell(rest)}` : ''}`;
  }
  if (n < 1_000_000_000) {
    const rest = n % 1_000_000;
    return `${spell(Math.floor(n / 1_000_000))} juta${rest ? ` ${spell(rest)}` : ''}`;
  }
  if (n < 1_000_000_000_000) {
    const rest = n % 1_000_000_000;
    return `${spell(Math.floor(n / 1_000_000_000))} miliar${rest ? ` ${spell(rest)}` : ''}`;
  }
  const rest = n % 1_000_000_000_000;
  return `${spell(Math.floor(n / 1_000_000_000_000))} triliun${rest ? ` ${spell(rest)}` : ''}`;
}

export function terbilang(n: number): string {
  const v = Math.floor(Math.abs(Number(n) || 0));
  if (v === 0) return 'nol';
  return spell(v).trim();
}

/** Terbilang dengan huruf pertama kapital, siap tampil: "Dua puluh satu juta ..." */
export function terbilangCapitalized(n: number): string {
  const words = terbilang(n);
  return words.charAt(0).toUpperCase() + words.slice(1);
}

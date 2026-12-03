// Helper hitung pembayaran faktur — anti hitung-ganda DP (K12).
// Pembayaran yang catatannya "Uang Muka (DP ...)" ADALAH penerimaan DP itu
// sendiri, jadi menjumlahkannya dengan down_payment_amount menghitung ganda
// (INV-2026-272: settled 10jt + DP 10jt = 20jt, sisa jadi 4jt padahal 14jt).

export type InvoicePaymentLike = {
  amount: number;
  status: string;
  notes?: string | null;
};

/** True bila catatan pembayaran menandai pembayaran DP / uang muka. */
export function isDownPaymentNote(notes: string | null | undefined): boolean {
  if (!notes) return false;
  return /\b(dp|down ?payment|uang muka)\b/i.test(notes);
}

/** Total pembayaran berstatus Lunas + total pembayaran DP (subset dari Lunas). */
export function splitSettledPayments(payments: InvoicePaymentLike[]): {
  settledTotal: number;
  dpPayments: number;
} {
  let settledTotal = 0;
  let dpPayments = 0;
  for (const p of payments) {
    if (p.status !== 'Lunas') continue;
    const amt = Number(p.amount) || 0;
    settledTotal += amt;
    if (isDownPaymentNote(p.notes)) dpPayments += amt;
  }
  return { settledTotal, dpPayments };
}

/**
 * DP yang belum tercatat sebagai pembayaran — tetap dihitung sebagai sudah
 * dibayar (perilaku K10: DP yang diabaikan dulu bikin balanceDue membengkak).
 * DP yang sudah tercatat sebagai pembayaran tidak dihitung dua kali.
 */
export function effectiveDownPayment(downPaymentAmount: number, dpPayments: number): number {
  return Math.max(0, (Number(downPaymentAmount) || 0) - dpPayments);
}

/** Total dibayar tanpa hitung ganda: settled + sisa DP yang belum tercatat. */
export function computeTotalPaid(
  payments: InvoicePaymentLike[],
  downPaymentAmount: number,
): number {
  const { settledTotal, dpPayments } = splitSettledPayments(payments);
  return settledTotal + effectiveDownPayment(downPaymentAmount, dpPayments);
}

/** Sisa tagihan tanpa hitung ganda. */
export function computeBalanceDue(
  total: number,
  payments: InvoicePaymentLike[],
  downPaymentAmount: number,
): number {
  return Math.max(0, (Number(total) || 0) - computeTotalPaid(payments, downPaymentAmount));
}

/**
 * Validasi jumlah pembayaran (K-10): harus > 0 dan tidak melebihi sisa
 * tagihan. Mengembalikan pesan error untuk pengguna, atau null bila valid.
 * `maxPayable` adalah sisa tagihan sebelum pembayaran ini (bila mengedit
 * pembayaran lama, panggil dengan sisa + jumlah lama pembayaran itu).
 */
export function getPaymentAmountError(amount: number, maxPayable: number): string | null {
  if (!Number.isFinite(amount) || amount <= 0) {
    return 'Jumlah pembayaran harus lebih dari Rp0.';
  }
  if (amount > maxPayable) {
    return `Jumlah pembayaran melebihi sisa tagihan (${formatRupiah(maxPayable)}).`;
  }
  return null;
}

function formatRupiah(value: number): string {
  return `Rp${Math.round(Number(value) || 0).toLocaleString('id-ID')}`;
}

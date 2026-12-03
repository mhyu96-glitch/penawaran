import { describe, it, expect } from 'vitest';
import {
  isDownPaymentNote,
  splitSettledPayments,
  effectiveDownPayment,
  computeTotalPaid,
  computeBalanceDue,
} from '../invoicePayments';

const DP_NOTE = 'Uang Muka (DP 46.5%) dari Penawaran #Q-2611-074';

describe('isDownPaymentNote', () => {
  it('mengenali catatan DP', () => {
    expect(isDownPaymentNote(DP_NOTE)).toBe(true);
    expect(isDownPaymentNote('DP 50%')).toBe(true);
    expect(isDownPaymentNote('Uang muka proyek')).toBe(true);
    expect(isDownPaymentNote('Down Payment awal')).toBe(true);
    expect(isDownPaymentNote('downpayment')).toBe(true);
  });

  it('tidak salah mengenali catatan biasa', () => {
    expect(isDownPaymentNote('Pelunasan')).toBe(false);
    expect(isDownPaymentNote('Pembayaran termin 1')).toBe(false);
    expect(isDownPaymentNote('Transfer bank')).toBe(false);
    expect(isDownPaymentNote(null)).toBe(false);
    expect(isDownPaymentNote(undefined)).toBe(false);
    expect(isDownPaymentNote('')).toBe(false);
  });
});

describe('hitung DP tanpa ganda (K12)', () => {
  it('INV-2026-272: DP tercatat sebagai pembayaran -> sisa Rp14.000.000', () => {
    const payments = [
      { amount: 10_000_000, status: 'Lunas', notes: DP_NOTE },
    ];
    expect(computeTotalPaid(payments, 10_000_000)).toBe(10_000_000);
    expect(computeBalanceDue(24_000_000, payments, 10_000_000)).toBe(14_000_000);
  });

  it('DP belum dibayar: DP tetap dihitung (perilaku K10 dipertahankan)', () => {
    expect(computeTotalPaid([], 10_000_000)).toBe(10_000_000);
    expect(computeBalanceDue(24_000_000, [], 10_000_000)).toBe(14_000_000);
  });

  it('DP + pelunasan: keduanya dihitung, tanpa ganda', () => {
    const payments = [
      { amount: 10_000_000, status: 'Lunas', notes: DP_NOTE },
      { amount: 5_000_000, status: 'Lunas', notes: 'Pelunasan' },
    ];
    expect(computeTotalPaid(payments, 10_000_000)).toBe(15_000_000);
    expect(computeBalanceDue(24_000_000, payments, 10_000_000)).toBe(9_000_000);
  });

  it('DP tercatat sebagian: hanya sisa DP yang ditambahkan', () => {
    const payments = [
      { amount: 6_000_000, status: 'Lunas', notes: 'Uang Muka DP' },
    ];
    expect(effectiveDownPayment(10_000_000, 6_000_000)).toBe(4_000_000);
    expect(computeTotalPaid(payments, 10_000_000)).toBe(10_000_000);
    expect(computeBalanceDue(24_000_000, payments, 10_000_000)).toBe(14_000_000);
  });

  it('pembayaran DP melebihi down_payment_amount: tidak jadi negatif', () => {
    const payments = [
      { amount: 12_000_000, status: 'Lunas', notes: DP_NOTE },
    ];
    expect(effectiveDownPayment(10_000_000, 12_000_000)).toBe(0);
    expect(computeTotalPaid(payments, 10_000_000)).toBe(12_000_000);
    expect(computeBalanceDue(24_000_000, payments, 10_000_000)).toBe(12_000_000);
  });

  it('pembayaran belum Lunas diabaikan', () => {
    const payments = [
      { amount: 10_000_000, status: 'Menunggu', notes: DP_NOTE },
    ];
    expect(splitSettledPayments(payments)).toEqual({ settledTotal: 0, dpPayments: 0 });
    // DP tetap dihitung sebagai sudah dibayar (K10) karena belum tercatat Lunas.
    expect(computeTotalPaid(payments, 10_000_000)).toBe(10_000_000);
  });

  it('tanpa DP: rumus sama seperti sebelumnya', () => {
    const payments = [
      { amount: 5_000_000, status: 'Lunas', notes: 'Pelunasan' },
    ];
    expect(computeTotalPaid(payments, 0)).toBe(5_000_000);
    expect(computeBalanceDue(24_000_000, payments, 0)).toBe(19_000_000);
  });
});

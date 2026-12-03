import { describe, it, expect } from 'vitest';
import { canAcceptQuote, isAcceptedQuoteStatus } from '../quoteStatus';
import { toLocalDateString } from '@/lib/utils';

describe('K-4: guard status penawaran', () => {
  it('hanya Terkirim yang boleh ditandai Diterima', () => {
    expect(canAcceptQuote('Terkirim')).toBe(true);
    expect(canAcceptQuote('sent')).toBe(true);
    expect(canAcceptQuote('terkirim')).toBe(true);
    expect(canAcceptQuote('Diterima')).toBe(false);
    expect(canAcceptQuote('Draf')).toBe(false);
    expect(canAcceptQuote('Ditolak')).toBe(false);
    expect(canAcceptQuote('Kedaluwarsa')).toBe(false);
    expect(canAcceptQuote(null)).toBe(false);
    expect(canAcceptQuote(undefined)).toBe(false);
    expect(canAcceptQuote('')).toBe(false);
  });

  it('status Diterima dikenali sebagai sudah diterima (idempotent, bukan transisi baru)', () => {
    expect(isAcceptedQuoteStatus('Diterima')).toBe(true);
    expect(isAcceptedQuoteStatus('accepted')).toBe(true);
    expect(isAcceptedQuoteStatus('Terkirim')).toBe(false);
    expect(isAcceptedQuoteStatus('Ditolak')).toBe(false);
  });
});

describe('K-19: toLocalDateString', () => {
  it('tanggal lokal tidak mundur (komponen lokal, bukan UTC)', () => {
    // 3 Des 2026 00:30 waktu lokal — toISOString() akan jadi 2 Des (UTC).
    const d = new Date(2026, 11, 3, 0, 30, 0);
    expect(toLocalDateString(d)).toBe('2026-12-03');
  });

  it('tengah malam dan akhir hari tetap di tanggal yang sama', () => {
    expect(toLocalDateString(new Date(2026, 11, 3, 0, 0, 0))).toBe('2026-12-03');
    expect(toLocalDateString(new Date(2026, 11, 3, 23, 59, 59))).toBe('2026-12-03');
  });

  it('nol-pad bulan dan hari', () => {
    expect(toLocalDateString(new Date(2026, 0, 5, 12, 0, 0))).toBe('2026-01-05');
  });

  it('input kosong / tidak valid -> undefined', () => {
    expect(toLocalDateString(null)).toBeUndefined();
    expect(toLocalDateString(undefined)).toBeUndefined();
    expect(toLocalDateString(new Date('bukan-tanggal'))).toBeUndefined();
  });
});

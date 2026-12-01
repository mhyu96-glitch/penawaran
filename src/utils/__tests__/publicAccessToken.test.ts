import { describe, it, expect, vi } from 'vitest';
import {
  buildPublicUrl,
  createPublicAccessToken,
  generatePublicAccessToken,
  hashPublicAccessToken,
  isTokenExpired,
  type PublicAccessTokenDb,
} from '../publicAccessToken';

// Hash hanya diuji bila crypto.subtle tersedia di lingkungan test (jsdom
// di Node modern menyediakannya, tapi jangan gagalkan suite bila tidak ada).
const subtleAvailable =
  typeof globalThis.crypto !== 'undefined' &&
  typeof globalThis.crypto.subtle !== 'undefined' &&
  typeof globalThis.crypto.subtle.digest === 'function';
const describeHash = subtleAvailable ? describe : describe.skip;

describe('generatePublicAccessToken', () => {
  it('menghasilkan string URL-safe 43 karakter (32 byte base64url tanpa padding)', () => {
    const token = generatePublicAccessToken();
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
  });

  it('menghasilkan token unik di setiap pemanggilan', () => {
    const tokens = new Set(Array.from({ length: 100 }, () => generatePublicAccessToken()));
    expect(tokens.size).toBe(100);
  });
});

describe('buildPublicUrl', () => {
  it('menambahkan ?token= ke URL absolut', () => {
    expect(buildPublicUrl('https://contoh.com/quote/public/abc', 'tok123')).toBe(
      'https://contoh.com/quote/public/abc?token=tok123',
    );
  });

  it('mempertahankan query yang sudah ada (pakai &)', () => {
    expect(buildPublicUrl('https://contoh.com/invoice/public/abc?ref=wa', 'tok123')).toBe(
      'https://contoh.com/invoice/public/abc?ref=wa&token=tok123',
    );
  });

  it('meng-encode karakter khusus di token', () => {
    const url = buildPublicUrl('https://contoh.com/quote/public/abc', 'a+b/c=');
    expect(url).toBe('https://contoh.com/quote/public/abc?token=a%2Bb%2Fc%3D');
  });
});

describe('isTokenExpired', () => {
  it('true untuk tanggal yang sudah lewat', () => {
    expect(isTokenExpired('2020-01-01T00:00:00.000Z')).toBe(true);
  });

  it('false untuk tanggal di masa depan', () => {
    expect(isTokenExpired('2999-01-01T00:00:00.000Z')).toBe(false);
  });

  it('false untuk null (token tanpa kedaluwarsa)', () => {
    expect(isTokenExpired(null)).toBe(false);
    expect(isTokenExpired(undefined)).toBe(false);
  });

  it('true untuk string tanggal yang tidak bisa dibaca', () => {
    expect(isTokenExpired('bukan-tanggal')).toBe(true);
  });
});

describeHash('hashPublicAccessToken', () => {
  it('cocok dengan vektor SHA-256 yang dikenal', async () => {
    // SHA-256('abc') — vektor standar.
    await expect(hashPublicAccessToken('abc')).resolves.toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
  });

  it('deterministik dan menghasilkan 64 karakter hex', async () => {
    const a = await hashPublicAccessToken('token-rahasia');
    const b = await hashPublicAccessToken('token-rahasia');
    expect(a).toBe(b);
    expect(a).toMatch(/^[0-9a-f]{64}$/);
    const c = await hashPublicAccessToken('token-lain');
    expect(c).not.toBe(a);
  });
});

describe('createPublicAccessToken', () => {
  // Fake client struktural — tidak mengimpor client Supabase asli.
  const makeFakeDb = (userId: string | null) => {
    const insert = vi.fn(
      async (_row: Record<string, unknown>) => ({ error: null }),
    );
    const db = {
      auth: {
        getUser: vi.fn(async () => ({
          data: { user: userId ? { id: userId } : null },
        })),
      },
      functions: { invoke: vi.fn() },
      from: vi.fn(() => ({ insert })),
    };
    return { db: db as unknown as PublicAccessTokenDb, insert };
  };

  it('menyimpan HANYA hash (bukan token mentah) + created_by + kedaluwarsa ~90 hari', async () => {
    const { db, insert } = makeFakeDb('user-123');
    const before = Date.now();
    const token = await createPublicAccessToken(db, 'quote', 'doc-uuid-1', 90);
    const after = Date.now();

    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(insert).toHaveBeenCalledTimes(1);
    const row = insert.mock.calls[0][0] as Record<string, unknown>;
    expect(row.document_type).toBe('quote');
    expect(row.document_id).toBe('doc-uuid-1');
    expect(row.created_by).toBe('user-123');
    // Yang disimpan adalah hash 64 hex, bukan token mentahnya.
    expect(row.token_hash as string).toMatch(/^[0-9a-f]{64}$/);
    expect(row.token_hash).not.toBe(token);
    expect(row.token_hash).toBe(await hashPublicAccessToken(token));
    // Kedaluwarsa ~90 hari dari sekarang (toleransi waktu eksekusi test).
    const expiresAt = Date.parse(row.expires_at as string);
    expect(expiresAt).toBeGreaterThanOrEqual(before + 90 * 24 * 60 * 60 * 1000);
    expect(expiresAt).toBeLessThanOrEqual(after + 90 * 24 * 60 * 60 * 1000);
  });

  it('daysValid 0 berarti tanpa kedaluwarsa (expires_at null)', async () => {
    const { db, insert } = makeFakeDb('user-123');
    await createPublicAccessToken(db, 'invoice', 'doc-uuid-2', 0);
    const row = insert.mock.calls[0][0] as Record<string, unknown>;
    expect(row.expires_at).toBeNull();
  });

  it('throw bila tidak ada user login', async () => {
    const { db } = makeFakeDb(null);
    await expect(
      createPublicAccessToken(db, 'quote', 'doc-uuid-1'),
    ).rejects.toThrow('login');
  });
});

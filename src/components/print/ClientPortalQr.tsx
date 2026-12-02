import { useMemo } from 'react';
import { qrcodegen } from '@/utils/qrcodegen';

// QR portal klien — digambar sebagai SVG (tajam saat dicetak), dibuat lokal di
// browser via qrcodegen (Nayuki, MIT, vendored di src/utils/qrcodegen.ts).
// Tidak ada data yang dikirim ke layanan QR pihak ketiga: URL portal (yang
// berisi access_key klien) hanya di-encode di perangkat pengguna.

type ClientPortalQrProps = {
  /** URL lengkap portal klien, mis. https://borneoetam.online/portal/<access_key> */
  url: string;
  /** Ukuran sisi QR dalam px (default 72 ≈ 19mm). */
  size?: number;
  /** Teks di bawah QR. */
  caption?: string;
};

export function ClientPortalQr({ url, size = 72, caption = 'Pindai — Portal Klien' }: ClientPortalQrProps) {
  const qr = useMemo(() => {
    if (!url) return null;
    try {
      return qrcodegen.QrCode.encodeText(url, qrcodegen.QrCode.Ecc.MEDIUM);
    } catch {
      return null;
    }
  }, [url]);

  if (!qr) return null;

  const border = 2; // quiet zone, dalam modul
  const modules = qr.size + border * 2;
  const cell = size / modules;
  const rects: JSX.Element[] = [];
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) {
      if (qr.getModule(x, y)) {
        rects.push(
          <rect
            key={`${x}-${y}`}
            x={(x + border) * cell}
            y={(y + border) * cell}
            width={cell + 0.02}
            height={cell + 0.02}
            fill="#0f172a"
          />,
        );
      }
    }
  }

  return (
    <div className="pd-qr">
      <svg
        width={size}
        height={size}
        viewBox={`0 0 ${size} ${size}`}
        role="img"
        aria-label="QR portal klien — pindai untuk membuka portal klien"
      >
        {rects}
      </svg>
      <div className="pd-qr-caption">{caption}</div>
    </div>
  );
}

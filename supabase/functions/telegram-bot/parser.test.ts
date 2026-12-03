import {
  cleanAddressRemainder,
  extractAddressFallback,
  isDealMessage,
  isExplicitNewQuoteOrInvoice,
  isTermsUpdateMessage,
  parseCustomItemsDetailed,
  parseCustomItemsFromText,
  reconcileCustomItems,
  shouldHandleAsAddressUpdate,
} from './parser.ts';

function assertEquals(actual: unknown, expected: unknown, msg?: string) {
  const a = JSON.stringify(actual);
  const b = JSON.stringify(expected);
  if (a !== b) {
    throw new Error(`${msg ? msg + ': ' : ''}expected ${b}, got ${a}`);
  }
}

Deno.test('isExplicitNewQuoteOrInvoice matches polite and spaced Indonesian quote/invoice prompts', () => {
  assertEquals(
    isExplicitNewQuoteOrInvoice(
      'Buatkan aku penawaran untuk pt muaratoyu subur lestari alamatnya https://maps.app.goo.gl/Cx6bfSGvD4FwXEPZA?g_st=ac'
    ),
    true
  );
  assertEquals(
    isExplicitNewQuoteOrInvoice(
      'Bro buat kan aku penawaran untuk pt muaratoyu subur lestari alamatnya https://maps.app.goo.gl/Cx6bfSGvD4FwXEPZA?g_st=ac'
    ),
    true
  );
  assertEquals(isExplicitNewQuoteOrInvoice('buat faktur dp 50%'), true);
  assertEquals(isExplicitNewQuoteOrInvoice('Buat pdf'), false);
  assertEquals(isExplicitNewQuoteOrInvoice('alamatnya https://maps.app.goo.gl/Cx6bfSGvD4FwXEPZA?g_st=ac'), false);
});

Deno.test('isDealMessage does not treat terms & conditions text as a deal', () => {
  // Teks syarat yang dikirim sebagai jawaban atas pertanyaan bot — kata
  // "disepakati" di dalamnya dulu memicu alur deal secara salah.
  assertEquals(
    isDealMessage(
      'Seluruh unit kamera, NVR/DVR & Harddisk WD Purple bergaransi resmi 12 Bulan. 2. Pembayaran DP 50% saat jadwal disepakati, pelunasan 50% setelah uji coba selesai. buat seperti ini'
    ),
    false
  );
  assertEquals(isDealMessage('DP 50% saat jadwal disepakati'), false);
  assertEquals(isDealMessage('garansi resmi 12 bulan semua unit'), false);
  assertEquals(isDealMessage('ubah syarat pembayaran jadi DP 50%'), false);
});

Deno.test('isDealMessage still triggers the deal flow on genuine confirmations', () => {
  assertEquals(isDealMessage('deal ya bro'), true);
  assertEquals(isDealMessage('proyek pak yusuf deal'), true);
  assertEquals(isDealMessage('deal pak yusuf'), true);
  assertEquals(isDealMessage('penawaran pak yusuf sudah diterima'), true);
  assertEquals(isDealMessage('pak yusuf sepakat pasang'), true);
  // Kata "deal" yang eksplisit mengalahkan guard topik syarat.
  assertEquals(isDealMessage('deal ya, syarat garansi 12 bulan'), true);
  assertEquals(isDealMessage(''), false);
});

Deno.test('isDealMessage (K-5) does not deal on a bare synonym without a target', () => {
  // Kata tunggal tanpa nama klien / nomor dokumen tidak langsung deal —
  // bot harus minta klarifikasi dulu, bukan deal penawaran terbaru.
  assertEquals(isDealMessage('disepakati'), false);
  assertEquals(isDealMessage('setuju'), false);
  assertEquals(isDealMessage('diterima'), false);
  assertEquals(isDealMessage('sepakat'), false);
  assertEquals(isDealMessage('klien sepakat pasang'), false);
  assertEquals(isDealMessage('penawaran sudah diterima'), false);
  // Dengan target, sinonim tetap deal.
  assertEquals(isDealMessage('pak yusuf setuju'), true);
  assertEquals(isDealMessage('disepakati pak yusuf'), true);
  assertEquals(isDealMessage('penawaran Q-2611-074 diterima'), true);
});

Deno.test('isTermsUpdateMessage drives the post-Gemini deal redirect', () => {
  // Teks syarat mirna yang Gemini salah klasifikasi sebagai deal_project:
  // guard pasca-Gemini harus mengalihkannya ke edit_document (terms terisi).
  assertEquals(
    isTermsUpdateMessage(
      'Seluruh unit kamera, NVR/DVR & Harddisk WD Purple bergaransi resmi 12 Bulan. 2. Pembayaran DP 50% saat jadwal disepakati, pelunasan 50% setelah uji coba selesai. buat seperti ini'
    ),
    true
  );
  // "DP 50% saat jadwal disepakati" saja -> bukan deal.
  assertEquals(isTermsUpdateMessage('DP 50% saat jadwal disepakati'), true);
  assertEquals(isTermsUpdateMessage('ubah syarat pembayaran jadi DP 50%'), true);
  // Konfirmasi deal asli -> tetap deal_project, tidak dialihkan.
  assertEquals(isTermsUpdateMessage('deal ya bro'), false);
  assertEquals(isTermsUpdateMessage('proyek pak yusuf deal'), false);
  // Kata "deal" eksplisit mengalahkan topik syarat.
  assertEquals(isTermsUpdateMessage('deal ya, syarat garansi 12 bulan'), false);
  assertEquals(isTermsUpdateMessage(''), false);
});

Deno.test('shouldHandleAsAddressUpdate blocks quote/invoice creation with Google Maps links', () => {
  const quotePrompt =
    'Buatkan aku penawaran untuk pt muaratoyu subur lestari alamatnya https://maps.app.goo.gl/Cx6bfSGvD4FwXEPZA?g_st=ac\nItem nya\nKomputer kasir fullest jual 8.500.000 2 unit\nProgram costum jual 1.500.000 2 unit';
  assertEquals(
    shouldHandleAsAddressUpdate(quotePrompt, {
      isCreateIntent: true,
      isExplicitNewDoc: isExplicitNewQuoteOrInvoice(quotePrompt),
      isAddProject: false,
      isEditProject: false,
      isCompleteProject: false,
      isAddressQuery: true,
    }),
    false
  );

  const standaloneMaps = 'alamatnya https://maps.app.goo.gl/Cx6bfSGvD4FwXEPZA?g_st=ac';
  assertEquals(
    shouldHandleAsAddressUpdate(standaloneMaps, {
      isCreateIntent: false,
      isExplicitNewDoc: false,
      isAddProject: false,
      isEditProject: false,
      isCompleteProject: false,
      isAddressQuery: true,
    }),
    true
  );
});

Deno.test('parseCustomItemsFromText parses quantity and unit on jual-only lines', () => {
  const raw = [
    'Buatkan aku penawaran untuk pt muaratoyu subur lestari alamatnya https://maps.app.goo.gl/Cx6bfSGvD4FwXEPZA?g_st=ac',
    'Item nya',
    'Komputer kasir fullest jual 8.500.000 2 unit',
    'Program costum jual 1.500.000 2 unit',
    'Akomodasi dan transportasi jual 1.500.000',
  ].join('\n');

  const items = parseCustomItemsFromText(raw);
  assertEquals(items.length, 3);
  assertEquals(items[0].description, 'Komputer kasir fullest');
  assertEquals(items[0].unit_price, 8500000);
  assertEquals(items[0].quantity, 2);
  assertEquals(items[0].unit, 'unit');

  assertEquals(items[1].description, 'Program costum');
  assertEquals(items[1].unit_price, 1500000);
  assertEquals(items[1].quantity, 2);
  assertEquals(items[1].unit, 'unit');

  assertEquals(items[2].description, 'Akomodasi dan transportasi');
  assertEquals(items[2].unit_price, 1500000);
  assertEquals(items[2].quantity, 1);
});

Deno.test('parseCustomItemsFromText parses plain item lines without modal/jual', () => {
  const raw = [
    'Buat kan penawaran untuk',
    'TK Negri 01 Tenggarong jln Tiung Tenggarong',
    'Item nya',
    'Kamera wifi + instalasi 5 unit 950.000',
    'Kabel LAN 150rb 2 roll',
    'Kabel HDMI 2.5jt',
  ].join('\n');

  const items = parseCustomItemsFromText(raw);
  assertEquals(items.length, 3);
  assertEquals(items[0].description, 'Kamera wifi + instalasi');
  assertEquals(items[0].unit_price, 950000);
  assertEquals(items[0].quantity, 5);
  assertEquals(items[0].unit, 'unit');
  assertEquals(items[1].description, 'Kabel LAN');
  assertEquals(items[1].unit_price, 150000);
  assertEquals(items[1].quantity, 2);
  assertEquals(items[1].unit, 'roll');
  assertEquals(items[2].description, 'Kabel HDMI');
  assertEquals(items[2].unit_price, 2500000);
  assertEquals(items[2].quantity, 1);
});

Deno.test('parseCustomItemsFromText ignores address lines and tiny amounts', () => {
  const raw = [
    'TK Negri 01 Tenggarong jln Tiung Tenggarong',
    'Jl. Sudirman No. 1.500',
    'Klem kabel 500',
    'Kamera wifi 5 unit',
  ].join('\n');
  assertEquals(parseCustomItemsFromText(raw).length, 0);
});

Deno.test('parseCustomItemsFromText (K-13) reads qty-first jual lines, not qty as price', () => {
  const items = parseCustomItemsFromText('Komputer kasir jual 2 unit 8.500.000');
  assertEquals(items.length, 1);
  assertEquals(items[0].description, 'Komputer kasir');
  assertEquals(items[0].quantity, 2);
  assertEquals(items[0].unit, 'unit');
  assertEquals(items[0].unit_price, 8500000);

  // Pola lama "harga qty unit" tetap jalan.
  const old = parseCustomItemsFromText('Komputer kasir fullest jual 8.500.000 2 unit');
  assertEquals(old[0].quantity, 2);
  assertEquals(old[0].unit_price, 8500000);

  // modal + jual dengan qty-first.
  const modal = parseCustomItemsFromText('Komputer kasir modal 5.000.000 jual 2 unit 8.500.000');
  assertEquals(modal[0].cost_price, 5000000);
  assertEquals(modal[0].unit_price, 8500000);
  assertEquals(modal[0].quantity, 2);
});

Deno.test('parseCustomItemsFromText (K-14) parses decimal commas and rb/jt suffixes', () => {
  // Koma desimal: 950.000,50 -> 950000 (bukan 95000050).
  const dec = parseCustomItemsFromText('Kamera jual 950.000,50 2 unit');
  assertEquals(dec[0].unit_price, 950000);
  assertEquals(dec[0].quantity, 2);

  // Sufiks: 1.000rb = 1.000 x 1000; 2.500rb = 2.500.000.
  const rb = parseCustomItemsFromText('Kabel jual 1.000rb 2 roll');
  assertEquals(rb[0].unit_price, 1000000);
  assertEquals(rb[0].quantity, 2);
  assertEquals(rb[0].unit, 'roll');
  const rb2 = parseCustomItemsFromText('Kabel jual 2.500rb');
  assertEquals(rb2[0].unit_price, 2500000);

  // Regresi: kasus TK Negri yang sudah lolos sebelumnya.
  const tk = parseCustomItemsFromText('Kamera wifi + instalasi 5 unit 950.000');
  assertEquals(tk[0].quantity, 5);
  assertEquals(tk[0].unit_price, 950000);
});

Deno.test('reconcileCustomItems fixes AI quantity mistake using deterministic parsed items', () => {
  const raw = [
    'Komputer kasir fullest jual 8.500.000 2 unit',
    'Program costum jual 1.500.000 2 unit',
    'Akomodasi dan transportasi jual 1.500.000',
  ].join('\n');
  const aiItems = [
    { description: 'Komputer kasir fullest', quantity: 2, unit: 'Unit', unit_price: 8500000, cost_price: 0 },
    { description: 'Program costum', quantity: 1, unit: 'Unit', unit_price: 1500000, cost_price: 0 },
    { description: 'Akomodasi dan transportasi', quantity: 1, unit: 'Unit', unit_price: 1500000, cost_price: 0 },
  ];

  const reconciled = reconcileCustomItems(aiItems, parseCustomItemsDetailed(raw));
  assertEquals(reconciled[1].quantity, 2);
  assertEquals(reconciled[1].unit_price, 1500000);
});

Deno.test('cleanAddressRemainder and extractAddressFallback strip nya and duplicate Maps URLs', () => {
  const url = 'https://maps.app.goo.gl/Cx6bfSGvD4FwXEPZA?g_st=ac';
  const msg = `Buatkan aku penawaran untuk pt muaratoyu subur lestari alamatnya ${url}`;
  const fallback = extractAddressFallback(msg);
  assertEquals(fallback, url);
  assertEquals(cleanAddressRemainder(`nya ${url}`, url), '');
  assertEquals(cleanAddressRemainder('Jl. Pramuka No. 10', url), 'Jl. Pramuka No. 10');
});

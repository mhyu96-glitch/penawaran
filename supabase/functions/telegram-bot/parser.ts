import { classifyItem, ItemCategory } from './pdf.ts';

export const MAPS_URL_REGEX =
  /(https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|www\.google\.com\/maps|maps\.google\.com)\/[^\s)]+)/i;

export interface ParsedCustomItem {
  description: string;
  cost_price: number;
  unit_price: number;
  quantity: number;
  unit: string;
  category: ItemCategory;
  explicitQty: boolean;
}

export interface AddressRouteFlags {
  isCreateIntent: boolean;
  isExplicitNewDoc: boolean;
  isAddProject: boolean;
  isEditProject: boolean;
  isCompleteProject: boolean;
  isAddressQuery: boolean;
}

/**
 * Detects whether a message explicitly requests creating a new quote or invoice
 * (including polite/spaced forms like "buat kan aku penawaran ...").
 */
export function isExplicitNewQuoteOrInvoice(raw: string): boolean {
  return /^(?:(?:bro|mas|tolong|coba)\s+)*(?:buat(?:\s*kan)?|bikin(?:\s*kan)?|terbitkan|buatin|bikinin)\s+(?:(?:aku|saya|kami|kita|dong|ya|lagi|baru)\s+)*(?:faktur|penawaran|invoice|quote)\b/i.test(
    (raw || '').trim()
  );
}

/**
 * Terms-topic detector shared by the deal guards: a message about terms &
 * conditions (syarat, ketentuan, garansi, pembayaran, pelunasan, DP, cicilan)
 * that does NOT explicitly say "deal" is a terms update, never a deal
 * confirmation — even if it contains a word like "disepakati" (e.g.
 * "Pembayaran DP 50% saat jadwal disepakati"). Used both by the fast-path
 * isDealMessage() and by the post-Gemini guard in index.ts, so a terms text
 * misclassified by Gemini as deal_project is redirected to edit_document.
 */
export function isTermsUpdateMessage(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  const talksTerms = /\b(?:syarat|ketentuan|garansi|pembayaran|pelunasan|cicilan|dp)\b/i.test(trimmed);
  const saysDeal = /\bdeal\b/i.test(trimmed);
  return talksTerms && !saysDeal;
}

/**
 * Deal guard: a message about terms & conditions (syarat, ketentuan, garansi,
 * pembayaran, pelunasan, DP, cicilan) is NOT a deal confirmation unless the
 * user explicitly says "deal". Without this guard, a word like "disepakati"
 * inside a terms text (e.g. "Pembayaran DP 50% saat jadwal disepakati")
 * hijacks the conversation into the deal flow and marks quotes as accepted.
 *
 * K-5: the softer synonyms (sepakat/disepakati/setuju/diterima/jadi pasang)
 * only count as a deal when they come WITH a target — a client name or a
 * document number — so a bare "disepakati" / "setuju" / "diterima" never
 * deals anything by itself. The explicit word "deal" (or "acc") is
 * unambiguous enough to count on its own; the flow in index.ts still asks
 * for the client/document when no target is present instead of falling back
 * to the latest quote. Genuine confirmations ("proyek pak yusuf deal",
 * "penawaran pak yusuf sudah diterima") still trigger the deal flow.
 */
export function isDealMessage(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (isTermsUpdateMessage(trimmed)) return false;
  // Kata "deal"/"acc" yang eksplisit = keputusan deal yang jelas.
  if (/\b(?:deal|acc)\b/i.test(trimmed)) return true;
  // Sinonim yang lebih lunak hanya deal bila disertai target (nama klien /
  // nomor dokumen). Hapus kata deal + kata pengisi, lalu lihat sisanya.
  const hasSoftDealWord =
    /(?:^|\s)(?:sepakat|disepakati|setuju|diterima|di\s*terima|jadi\s*pasang)(?:$|\s|[!?.,])/i.test(trimmed) ||
    /(?:penawaran|quote)\s*(?:sudah\s*)?(?:di\s*)?terima/i.test(trimmed);
  if (!hasSoftDealWord) return false;
  if (/(?:QUO|INV|Q-\d|INV-\d|BE-(?:CCTV|POS))\/[A-Z0-9/-]+/i.test(trimmed)) return true;
  // Sisa kata setelah membuang kata deal + kata pengisi: bila masih ada
  // (nama klien / nomor dokumen), barulah ini deal bertarget.
  const fillers = new Set([
    'sepakat', 'disepakati', 'setuju', 'diterima', 'di', 'terima', 'jadi', 'pasang',
    'penawaran', 'quote', 'faktur', 'invoice', 'proyek', 'project', 'pekerjaan',
    'klien', 'pelanggan', 'pak', 'bu', 'haji', 'om', 'mas', 'bro', 'ya', 'dong',
    'oke', 'ok', 'sudah', 'udah', 'tolong', 'ini', 'itu', 'nya', 'q', 'quo', 'inv',
  ]);
  const remainder = trimmed
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w && !fillers.has(w));
  return remainder.length > 0;
}

/**
 * Ensures standalone address/Google Maps fast-path only intercepts location
 * updates and never hijacks new quote/invoice/project creation or edits.
 */
export function shouldHandleAsAddressUpdate(trimmed: string, flags: AddressRouteFlags): boolean {
  if (!flags.isAddressQuery) return false;
  const isEditDocument = /^(?:bro\s+)?(?:edit|ubah|ganti|update|revisi)\s+(?:penawaran|quote|faktur|invoice)\b/i.test(
    trimmed
  );
  if (
    flags.isExplicitNewDoc ||
    flags.isAddProject ||
    flags.isEditProject ||
    flags.isCompleteProject ||
    isEditDocument
  ) {
    return false;
  }
  const hasDocCreateKeywords = /\b(?:penawaran|quote|faktur|invoice|proyek|project|projeck|paket|modal|jual)\b/i.test(
    trimmed
  );
  if (hasDocCreateKeywords) return false;
  if (flags.isCreateIntent) {
    // Allow genuine standalone address lines that happen to contain "unit" (e.g. "alamatnya Ruko Unit 2").
    const startsWithAddressKeyword = /^(?:bro\s+)?(?:alamat(?:[ -]?nya)?|lokasi(?:[ -]?nya)?)\b/i.test(trimmed);
    const hasCustomLine = parseCustomItemsFromText(trimmed).length > 0;
    if (!startsWithAddressKeyword || hasCustomLine) return false;
  }
  return true;
}

/**
 * Strips Google Maps URLs and Indonesian address filler words (such as "nya",
 * "alamatnya", or "ini") so resolved place names do not retain artifacts.
 */
export function cleanAddressRemainder(rawAddr: string | null | undefined, mapsUrl?: string | null): string {
  let addr = (rawAddr || '').trim();
  if (mapsUrl) {
    addr = addr.split(mapsUrl).join('').trim();
  }
  addr = addr
    .replace(
      /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|www\.google\.com\/maps|maps\.google\.com)\/[^\s)]+/gi,
      ''
    )
    .replace(/\(\s*\)/g, '')
    .replace(/^(?:nya|ini|di\s*sini|berikut|alamat(?:[ -]?nya)?|lokasi(?:[ -]?nya)?|-|:|=|,)[\s:=-]*/i, '')
    .replace(/[\s,]+$/g, '')
    .trim();

  if (/^(?:nya|ini|di\s*sini|berikut|alamat(?:[ -]?nya)?|lokasi(?:[ -]?nya)?|-|:|=)$/i.test(addr)) {
    return '';
  }
  return addr;
}

/**
 * Extracts explicit address text from natural prompts like "alamatnya ..." or
 * "lokasi: ...", without leaving a dangling "nya" prefix.
 */
export function extractAddressFallback(text: string): string | null {
  const addrMatch = text.match(/(?:alamat|lokasi)(?:[ -]?nya)?\s*[:=]?\s*([^\n\r]+)/i);
  if (!addrMatch) return null;
  const candidate = addrMatch[1].trim();
  return candidate || null;
}

/**
 * K-14: parses Indonesian price strings correctly.
 * - Thousands separators: "950.000" -> 950000, "8.500.000" -> 8500000.
 * - Decimal comma: "950.000,50" -> 950000 (sen dibulatkan ke bawah / diabaikan,
 *   bukan ditempel jadi 95000050); "1,5jt" -> 1500000.
 * - Suffixes multiply the WHOLE number, not just the part before the dot:
 *   "1.000rb" -> 1000 x 1000 = 1000000; "2.500rb" -> 2500000; "2.5jt" -> 2500000.
 * - A single dot followed by 1-2 digits is a decimal point ("2.5" -> 2.5);
 *   a single dot followed by exactly 3 digits is a thousands separator.
 */
function parseIndoPrice(s: string): number {
  if (!s) return 0;
  const clean = s.toLowerCase().trim();
  let mult = 1;
  let numPart = clean;
  const suf = clean.match(/^(.*?)\s*(jt|juta|rb|ribu|k)\s*$/);
  if (suf && /^[\d.,\s]+$/.test(suf[1].trim())) {
    numPart = suf[1].trim();
    mult = /^(jt|juta)$/.test(suf[2]) ? 1_000_000 : 1000;
  }
  if (!/[\d]/.test(numPart)) return 0;
  let value: number;
  if (numPart.includes(',')) {
    // Koma = pemisah desimal; titik sebelumnya = pemisah ribuan.
    const [intRaw, ...fracParts] = numPart.split(',');
    const intDigits = intRaw.replace(/[^0-9]/g, '');
    const fracDigits = fracParts.join('').replace(/[^0-9]/g, '');
    const intVal = intDigits ? parseInt(intDigits, 10) : 0;
    const fracVal = fracDigits ? parseInt(fracDigits, 10) / Math.pow(10, fracDigits.length) : 0;
    value = intVal + fracVal;
  } else if (numPart.includes('.')) {
    const dotParts = numPart.split('.');
    if (dotParts.length > 2) {
      // Beberapa titik = semuanya pemisah ribuan ("8.500.000").
      const digits = numPart.replace(/[^0-9]/g, '');
      value = digits ? parseInt(digits, 10) : 0;
    } else if (dotParts[1].length === 3) {
      // Satu titik + tepat 3 digit = pemisah ribuan ("950.000").
      const digits = numPart.replace(/[^0-9]/g, '');
      value = digits ? parseInt(digits, 10) : 0;
    } else {
      // Satu titik + 1-2 digit = desimal ("2.5" -> 2.5).
      value = parseFloat(numPart.replace(/[^0-9.]/g, ''));
    }
  } else {
    const digits = numPart.replace(/[^0-9]/g, '');
    value = digits ? parseInt(digits, 10) : 0;
  }
  if (!Number.isFinite(value)) return 0;
  // Sen rupiah tidak ada pecahannya: bulatkan ke bawah setelah dikali sufiks.
  return Math.floor(value * mult);
}

const JUAL_UNITS = ['titik', 'unit', 'roll', 'meter', 'pcs', 'set', 'paket', 'buah', 'lot'];

function isPriceLikeToken(tok: string | undefined): boolean {
  if (!tok) return false;
  const t = tok.toLowerCase();
  if (!/^[\d.,]+(?:\s*(?:rb|ribu|k|jt|juta))?$/.test(t)) return false;
  if (/[.,]/.test(t) || /(rb|ribu|k|jt|juta)$/.test(t)) return true;
  const n = parseInt(t.replace(/[^0-9]/g, ''), 10);
  return Number.isFinite(n) && n >= 1000;
}

function parseJualSegment(
  jualStr: string,
  lines: string[],
  nextLineIdx: number,
  desc: string,
  defaultUnit: string
): { unit_price: number; quantity: number; unit: string; explicitQty: boolean; consumedNextLine: boolean } {
  const jualParts = jualStr.trim().split(/\s+/).filter(Boolean);

  // K-13: pola "qty unit harga" setelah kata `jual`, mis.
  // "jual 2 unit 8.500.000" -> qty 2, harga 8.500.000 (bukan harga 2).
  // Token pertama HANYA dianggap qty bila sesudahnya ada token harga yang
  // jelas (berisi titik/koma/sufiks, atau angka >= 1000).
  let qtyFirst: { quantity: number; unit: string; priceIdx: number } | null = null;
  const firstQty = jualParts[0]?.match(/^(\d+)([a-zA-Z]+)?$/);
  if (firstQty) {
    const q = parseInt(firstQty[1], 10);
    const attachedUnit = (firstQty[2] || '').toLowerCase();
    if (attachedUnit && JUAL_UNITS.includes(attachedUnit) && isPriceLikeToken(jualParts[1])) {
      qtyFirst = { quantity: q, unit: firstQty[2]!, priceIdx: 1 };
    } else if (!attachedUnit && jualParts[1] && JUAL_UNITS.includes(jualParts[1].toLowerCase()) && isPriceLikeToken(jualParts[2])) {
      qtyFirst = { quantity: q, unit: jualParts[1], priceIdx: 2 };
    } else if (!attachedUnit && isPriceLikeToken(jualParts[1])) {
      qtyFirst = { quantity: q, unit: defaultUnit, priceIdx: 1 };
    }
  }

  let priceStr: string;
  let qtyIdx: number;
  let quantity = 1;
  let unit = defaultUnit;
  let explicitQty = false;
  let consumedNextLine = false;

  if (qtyFirst) {
    // Harga ada di priceIdx; sufiks skala ("rb"/"jt") boleh menempel di
    // token harga atau berdiri sendiri tepat sesudahnya.
    priceStr = jualParts[qtyFirst.priceIdx];
    qtyIdx = qtyFirst.priceIdx + 1;
    if (jualParts[qtyIdx] && /^(?:rb|ribu|k|jt|juta)$/i.test(jualParts[qtyIdx])) {
      priceStr = `${priceStr}${jualParts[qtyIdx]}`;
      qtyIdx++;
    }
    quantity = qtyFirst.quantity;
    unit = qtyFirst.unit;
    explicitQty = true;
  } else {
    const hasScaleToken = jualParts.length >= 2 && /^(?:rb|ribu|k|jt|juta)$/i.test(jualParts[1]);
    priceStr = hasScaleToken ? `${jualParts[0]}${jualParts[1]}` : jualParts[0] || '';
    qtyIdx = hasScaleToken ? 2 : 1;
  }

  if (!qtyFirst) {
    const inlineQty = jualParts[qtyIdx]?.match(/^(\d+)([a-zA-Z]+)?$/);
    if (inlineQty) {
      quantity = parseInt(inlineQty[1], 10);
      explicitQty = true;
      if (inlineQty[2]) {
        unit = inlineQty[2];
      } else if (jualParts[qtyIdx + 1] && /^[a-zA-Z]+$/.test(jualParts[qtyIdx + 1])) {
        unit = jualParts[qtyIdx + 1];
      }
    } else if (nextLineIdx < lines.length) {
      const nextMatch = lines[nextLineIdx].match(/^(\d+)\s*([a-zA-Z]+)?$/);
      if (nextMatch) {
        quantity = parseInt(nextMatch[1], 10);
        explicitQty = true;
        consumedNextLine = true;
        if (nextMatch[2]) unit = nextMatch[2];
      }
    }
  }

  if (!explicitQty) {
    const descQtyMatch = desc.match(/(\d+)\s*(titik|unit|roll|meter|pcs|set|paket|buah|lot)/i);
    if (descQtyMatch) {
      quantity = parseInt(descQtyMatch[1], 10);
      unit = descQtyMatch[2];
      explicitQty = true;
    }
  }

  return {
    unit_price: parseIndoPrice(priceStr),
    quantity,
    unit,
    explicitQty,
    consumedNextLine,
  };
}

/**
 * Deterministically extracts item lines written with `modal ... jual ...` or
 * `jual <harga> [<qty> <unit>]`, preserving explicit quantities and units.
 */
export function parseCustomItemsDetailed(text: string): ParsedCustomItem[] {
  const items: ParsedCustomItem[] = [];
  const lines = (text || '')
    .split(/[\r\n]+/)
    .map((l) => l.trim())
    .filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    let line = lines[i];
    if (
      /^(?:bro|buat|buatkan|bikin|terbitkan|faktur|penawaran|alamat|lokasi)\b/i.test(line) &&
      !line.toLowerCase().includes('modal') &&
      !line.toLowerCase().includes('jual')
    ) {
      continue;
    }

    line = line.replace(/^(?:item\s+nya|item)\s*[:=]?\s*/i, '').trim();
    if (!line) continue;

    const lower = line.toLowerCase();
    const modalIdx = lower.indexOf('modal');
    const jualIdx = lower.indexOf('jual');

    if (modalIdx !== -1 && jualIdx !== -1 && modalIdx < jualIdx) {
      const desc = line.slice(0, modalIdx).trim();
      const modalStr = line.slice(modalIdx + 5, jualIdx).trim();
      const jualStr = line.slice(jualIdx + 4).trim();
      const parsedJual = parseJualSegment(jualStr, lines, i + 1, desc, 'Unit');
      if (parsedJual.consumedNextLine) i++;

      items.push({
        description: desc,
        cost_price: parseIndoPrice(modalStr),
        unit_price: parsedJual.unit_price,
        quantity: parsedJual.quantity,
        unit: parsedJual.unit,
        category: 'item_utama',
        explicitQty: parsedJual.explicitQty,
      });
      continue;
    }

    if (modalIdx !== -1 && jualIdx === -1 && i + 1 < lines.length && lines[i + 1].toLowerCase().startsWith('jual')) {
      const desc = line.slice(0, modalIdx).trim();
      const modalStr = line.slice(modalIdx + 5).trim();
      const jualStr = lines[i + 1].slice(4).trim();
      const parsedJual = parseJualSegment(jualStr, lines, i + 2, desc, 'Unit');
      i++;
      if (parsedJual.consumedNextLine) i++;

      items.push({
        description: desc,
        cost_price: parseIndoPrice(modalStr),
        unit_price: parsedJual.unit_price,
        quantity: parsedJual.quantity,
        unit: parsedJual.unit,
        category: 'item_utama',
        explicitQty: parsedJual.explicitQty,
      });
      continue;
    }

    if (jualIdx !== -1 && modalIdx === -1) {
      const desc = line.slice(0, jualIdx).trim();
      const jualStr = line.slice(jualIdx + 4).trim();
      const parsedJual = parseJualSegment(jualStr, lines, i + 1, desc, 'Titik');
      if (parsedJual.consumedNextLine) i++;

      items.push({
        description: desc,
        cost_price: 0,
        unit_price: parsedJual.unit_price,
        quantity: parsedJual.quantity,
        unit: parsedJual.unit,
        category: classifyItem({
          description: desc,
          quantity: parsedJual.quantity,
          unit: parsedJual.unit,
          unit_price: parsedJual.unit_price,
        }),
        explicitQty: parsedJual.explicitQty,
      });
      continue;
    }

    // Fallback: baris item polos tanpa kata "modal"/"jual", mis.
    // "Kamera wifi + instalasi 5 unit 950.000" atau "Kabel HDMI 2.5jt".
    // Harga harus berformat jelas (ribuan bertitik atau bersufiks rb/jt/k)
    // dan >= Rp1.000, supaya nomor rumah / nomor jalan tidak kebaca
    // sebagai item. Baris yang mirip alamat (jln/jl./no./rt/rw) dilewati.
    // Dua urutan didukung: "deskripsi qty unit harga" dan
    // "deskripsi harga qty unit".
    const priceEnd = line.match(/^(.*?)\s+((?:\d{1,3}(?:[.,]\d{3})+)|(?:[\d.,]+\s*(?:rb|ribu|k|jt|juta)))\s*$/i);
    let plainDesc = '';
    let plainQty = 1;
    let plainUnit = 'Unit';
    let plainPriceStr = '';
    let plainExplicitQty = false;
    if (priceEnd) {
      plainDesc = priceEnd[1].trim();
      plainPriceStr = priceEnd[2];
      const qtyMatch = plainDesc.match(/^(.*?)\s+(\d+)\s*(unit|pcs|titik|roll|meter|set|paket|buah|lot)\s*$/i);
      if (qtyMatch) {
        plainDesc = qtyMatch[1].trim();
        plainQty = parseInt(qtyMatch[2], 10);
        plainUnit = qtyMatch[3];
        plainExplicitQty = true;
      }
    } else {
      const priceMid = line.match(/^(.*?)\s+((?:\d{1,3}(?:[.,]\d{3})+)|(?:[\d.,]+\s*(?:rb|ribu|k|jt|juta)))\s+(\d+)\s*(unit|pcs|titik|roll|meter|set|paket|buah|lot)\s*$/i);
      if (priceMid) {
        plainDesc = priceMid[1].trim();
        plainPriceStr = priceMid[2];
        plainQty = parseInt(priceMid[3], 10);
        plainUnit = priceMid[4];
        plainExplicitQty = true;
      }
    }
    if (plainPriceStr) {
      const unitPrice = parseIndoPrice(plainPriceStr);
      const looksLikeAddress = /\b(?:jln|jalan|gang|rt|rw)\b|(?:jl\.|kel\.|kec\.|no\.)/i.test(plainDesc);
      if (plainDesc && !looksLikeAddress && unitPrice >= 1000 && plainQty > 0) {
        items.push({
          description: plainDesc,
          cost_price: 0,
          unit_price: unitPrice,
          quantity: plainQty,
          unit: plainUnit,
          category: classifyItem({ description: plainDesc, quantity: plainQty, unit: plainUnit, unit_price: unitPrice }),
          explicitQty: plainExplicitQty,
        });
      }
    }
  }

  return items;
}

/**
 * Strips parser-only metadata and returns database-ready item entries.
 */
export function parseCustomItemsFromText(text: string): Array<{
  description: string;
  cost_price: number;
  unit_price: number;
  quantity: number;
  unit: string;
  category: ItemCategory;
}> {
  return parseCustomItemsDetailed(text).map(({ explicitQty: _explicitQty, ...item }) => item);
}

function normalizeDescForMatch(s: string): string {
  return (s || '')
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Reconciles AI-extracted extra_items with deterministic parsed custom lines so
 * LLM mistakes on explicit quantity/unit/price (like dropping 2 unit -> 1) are fixed.
 */
export function reconcileCustomItems(aiItems: any[] | undefined, parsedItems: ParsedCustomItem[]): any[] {
  const cleanParsed = parsedItems.map(({ explicitQty: _explicitQty, ...item }) => item);
  if (!aiItems || aiItems.length === 0) return cleanParsed;
  if (parsedItems.length === 0) return aiItems;

  return aiItems.map((aiItem) => {
    const aiNorm = normalizeDescForMatch(aiItem?.description || '');
    const matched = parsedItems.find((p) => {
      const pNorm = normalizeDescForMatch(p.description);
      return Boolean(pNorm && aiNorm && (aiNorm === pNorm || aiNorm.includes(pNorm) || pNorm.includes(aiNorm)));
    });
    if (!matched) return aiItem;

    return {
      ...aiItem,
      unit_price: matched.unit_price > 0 ? matched.unit_price : aiItem.unit_price,
      cost_price: matched.cost_price > 0 ? matched.cost_price : aiItem.cost_price,
      quantity: matched.explicitQty ? matched.quantity : aiItem.quantity,
      unit: matched.explicitQty && matched.unit ? matched.unit : aiItem.unit,
    };
  });
}

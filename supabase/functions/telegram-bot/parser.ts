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
 * Genuine confirmations ("deal ya", "proyek pak yusuf deal", "klien sepakat
 * pasang") still trigger the deal flow.
 */
export function isDealMessage(raw: string): boolean {
  const trimmed = (raw || '').trim();
  if (!trimmed) return false;
  if (isTermsUpdateMessage(trimmed)) return false;
  return /(?:^|\s)(?:deal|sepakat|disepakati|setuju|diterima|di\s*terima|deal\s*ya|jadi\s*pasang|acc)(?:$|\s|[!?.,])/i.test(trimmed) ||
    /(?:penawaran|quote)\s*(?:sudah\s*)?(?:di\s*)?terima/i.test(trimmed);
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

function parseIndoPrice(s: string): number {
  if (!s) return 0;
  const clean = s.toLowerCase().trim();
  if (clean.includes('jt') || clean.includes('juta')) {
    const n = parseFloat(clean.replace(/[^0-9.,]/g, '').replace(',', '.'));
    return Number.isFinite(n) ? Math.round(n * 1_000_000) : 0;
  }
  if (clean.includes('rb') || clean.includes('k') || clean.includes('ribu')) {
    const n = parseFloat(clean.replace(/[^0-9.,]/g, '').replace(',', '.'));
    return Number.isFinite(n) ? Math.round(n * 1_000) : 0;
  }
  const digits = clean.replace(/[^0-9]/g, '');
  return digits ? parseInt(digits, 10) : 0;
}

function parseJualSegment(
  jualStr: string,
  lines: string[],
  nextLineIdx: number,
  desc: string,
  defaultUnit: string
): { unit_price: number; quantity: number; unit: string; explicitQty: boolean; consumedNextLine: boolean } {
  const jualParts = jualStr.trim().split(/\s+/).filter(Boolean);
  const hasScaleToken = jualParts.length >= 2 && /^(?:rb|ribu|k|jt|juta)$/i.test(jualParts[1]);
  const priceStr = hasScaleToken ? `${jualParts[0]}${jualParts[1]}` : jualParts[0] || '';
  const qtyIdx = hasScaleToken ? 2 : 1;

  let quantity = 1;
  let unit = defaultUnit;
  let explicitQty = false;
  let consumedNextLine = false;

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

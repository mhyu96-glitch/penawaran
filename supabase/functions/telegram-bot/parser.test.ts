import {
  cleanAddressRemainder,
  extractAddressFallback,
  isExplicitNewQuoteOrInvoice,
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

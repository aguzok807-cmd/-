import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

function loadCafeLogic() {
  const html = fs.readFileSync('index.html', 'utf8');
  const scriptMatch = html.match(/<script>([\s\S]*?)<\/script>/);
  assert.ok(scriptMatch, 'Expected inline <script> in index.html');
  const rawScript = scriptMatch[1];

  // Slice only config, menu, and pure logic sections before DOM state/init
  const marker = '/* =====================================================================\n         4. СОСТОЯНИЕ И DOM-РЕНДЕРИНГ';
  const splitIdx = rawScript.indexOf(marker);
  assert.ok(splitIdx > 0, 'Expected state section marker in inline script');
  const pureCode = rawScript.slice(0, splitIdx);

  const context = vm.createContext({
    encodeURIComponent,
  });
  vm.runInContext(
    `${pureCode}\nthis.__exports = { CAFE_CONFIG, MENU_ITEMS, BOOK_SPREADS, BOOKMARK_TO_SPREAD, COOKING_STYLES, TUBING_LIMITS, READINESS_OPTIONS, buildCartKey, clampNumber, pluralizeTubes, calculateTubingPrice, buildTubingCartKey, formatTubingMeta, addTubingToCart, updateCartEntryByKey, resolveReadinessText, formatRubles, pluralizePositions, filterMenuItems, addOrUpdateCartItem, removeCartEntry, getCartTotals, formatOrderMessage, buildMessengerUrls };`,
    context
  );
  return context.__exports;
}

const logic = loadCafeLogic();

test('CAFE_CONFIG and MENU_ITEMS match required cafe specifications', () => {
  assert.equal(logic.CAFE_CONFIG.phone, '');
  assert.match(logic.CAFE_CONFIG.hoursShort, /21:00/);
  assert.equal(logic.MENU_ITEMS.length, 7);

  const khychins = logic.filterMenuItems(logic.MENU_ITEMS, 'khychin');
  assert.equal(khychins.length, 5);
  assert.ok(khychins.every((item: { price: number; hasStyleChoice: boolean; image: string }) => item.price === 300 && item.hasStyleChoice && item.image === ''));
  assert.equal(
    khychins.map((item: { number: string }) => item.number).join(','),
    '01,02,03,04,05'
  );

  const hot = logic.filterMenuItems(logic.MENU_ITEMS, 'hot');
  assert.equal(hot.length, 1);
  assert.equal(hot[0].title, 'Домашний борщ');
  assert.equal(hot[0].price, 300);

  const tubing = logic.filterMenuItems(logic.MENU_ITEMS, 'tubing');
  assert.equal(tubing.length, 1);
  assert.equal(tubing[0].price, 500);
  assert.equal(tubing[0].isSpecial, true);
});

test('cart keeps Baked and Fried variants separate and computes exact totals', () => {
  let cart = {};
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'khychin-meat', 'Печеный', 1);
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'khychin-meat', 'Жареный', 2);
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'snow-tubing', null, 1);

  const totals = logic.getCartTotals(cart);
  assert.equal(totals.entries.length, 3);
  assert.equal(totals.totalCount, 4);
  assert.equal(totals.totalSum, 300 + 600 + 500);

  // Decrement baked to zero removes only baked key
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'khychin-meat', 'Печеный', -1);
  const afterDec = logic.getCartTotals(cart);
  assert.equal(afterDec.entries.length, 2);
  assert.equal(afterDec.totalCount, 3);
  assert.equal(afterDec.totalSum, 1100);
});

test('removeCartEntry drops requested key without affecting other items', () => {
  let cart = {};
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'homemade-borscht', null, 2);
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'khychin-assorti', 'Жареный', 1);
  cart = logic.removeCartEntry(cart, logic.buildCartKey('homemade-borscht', null));

  const totals = logic.getCartTotals(cart);
  assert.equal(totals.totalCount, 1);
  assert.equal(totals.totalSum, 300);
});

test('Russian pluralization and currency formatting are exact', () => {
  assert.equal(logic.pluralizePositions(1), '1 позиция');
  assert.equal(logic.pluralizePositions(2), '2 позиции');
  assert.equal(logic.pluralizePositions(4), '4 позиции');
  assert.equal(logic.pluralizePositions(5), '5 позиций');
  assert.equal(logic.pluralizePositions(11), '11 позиций');
  assert.equal(logic.pluralizePositions(21), '21 позиция');
  assert.equal(logic.formatRubles(1400), '1\u00A0400\u00A0₽');
});

test('formatOrderMessage includes style, format, pickup time, name, comment, and sum', () => {
  let cart = {};
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'khychin-cheese-herbs', 'Жареный', 2);
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'snow-tubing', null, 1);
  const { entries } = logic.getCartTotals(cart);

  const msg = logic.formatOrderMessage({
    cafeName: logic.CAFE_CONFIG.name,
    cartEntries: entries,
    format: 'pickup',
    pickupTime: '14:30',
    customerName: 'Дарья',
    comment: 'Без лука, пожалуйста',
  });

  assert.match(msg, /У Алимурата и Мадины/);
  assert.match(msg, /Имя: Дарья/);
  assert.match(msg, /Забрать к определенному времени \(14:30\)/);
  assert.match(msg, /Хычин с сыром и зеленью \(Жареный\) — 2 × 300\s₽ = 600\s₽/);
  assert.match(msg, /Катание на ватрушках \/ Тюбинг — 1 × 500\s₽ = 500\s₽/);
  assert.match(msg, /Итого: 1\s100\s₽/);
  assert.match(msg, /Комментарий: Без лука, пожалуйста/);
});

test('buildMessengerUrls handles empty and configured phone/telegram cleanly', () => {
  const emptyLinks = logic.buildMessengerUrls({ phone: '', telegramUsername: '' }, 'Привет');
  assert.equal(emptyLinks.hasDirectContact, false);
  assert.match(emptyLinks.whatsappUrl, /^https:\/\/wa\.me\/\?text=/);
  assert.match(emptyLinks.telegramUrl, /^https:\/\/t\.me\/share\/url\?text=/);

  const directLinks = logic.buildMessengerUrls(
    { phone: '+7 (928) 555-01-02', telegramUsername: '@arkhyz_cafe' },
    'Заказ'
  );
  assert.equal(directLinks.hasDirectContact, true);
  assert.match(directLinks.whatsappUrl, /^https:\/\/wa\.me\/79285550102\?text=/);
  assert.match(directLinks.telegramUrl, /^https:\/\/t\.me\/arkhyz_cafe\?text=/);
});

test('BOOK_SPREADS and BOOKMARK_TO_SPREAD define 5 spreads covering every menu item', () => {
  assert.equal(logic.BOOK_SPREADS.length, 5);
  assert.equal(logic.BOOK_SPREADS[0].left.type, 'cover');
  assert.equal(logic.BOOK_SPREADS[0].right.type, 'story');

  const spreadItems = [
    `${logic.BOOK_SPREADS[1].left.itemId},${logic.BOOK_SPREADS[1].right.itemId}`,
    `${logic.BOOK_SPREADS[2].left.itemId},${logic.BOOK_SPREADS[2].right.itemId}`,
    `${logic.BOOK_SPREADS[3].left.itemId},${logic.BOOK_SPREADS[3].right.itemId}`,
    `${logic.BOOK_SPREADS[4].left.type}:${logic.BOOK_SPREADS[4].left.itemId},${logic.BOOK_SPREADS[4].right.itemId}`,
  ].join('|');

  assert.equal(
    spreadItems,
    'khychin-meat,khychin-cheese|khychin-cheese-herbs,khychin-cheese-potato|khychin-assorti,homemade-borscht|photo:snow-tubing,snow-tubing'
  );

  assert.equal(logic.BOOKMARK_TO_SPREAD.intro, 0);
  assert.equal(logic.BOOKMARK_TO_SPREAD.khychin, 1);
  assert.equal(logic.BOOKMARK_TO_SPREAD.hot, 3);
  assert.equal(logic.BOOKMARK_TO_SPREAD.tubing, 4);
});

test('tubing calculator computes 500 * tubes * hours with limits and Russian pluralization', () => {
  assert.equal(logic.calculateTubingPrice(500, 1, 1), 500);
  assert.equal(logic.calculateTubingPrice(500, 3, 2), 3000);
  assert.equal(logic.calculateTubingPrice(500, 6, 4), 12000);
  // Clamping out-of-range values
  assert.equal(logic.calculateTubingPrice(500, 0, 9), 500 * 1 * 4);
  assert.equal(logic.calculateTubingPrice(500, 12, 0), 500 * 6 * 1);

  assert.equal(logic.pluralizeTubes(1), '1 ватрушка');
  assert.equal(logic.pluralizeTubes(2), '2 ватрушки');
  assert.equal(logic.pluralizeTubes(4), '4 ватрушки');
  assert.equal(logic.pluralizeTubes(5), '5 ватрушек');
  assert.equal(logic.pluralizeTubes(6), '6 ватрушек');

  let cart = {};
  cart = logic.addTubingToCart(cart, logic.MENU_ITEMS, 2, 2, 1);
  cart = logic.addTubingToCart(cart, logic.MENU_ITEMS, 1, 1, 1);
  const totals = logic.getCartTotals(cart);
  assert.equal(totals.entries.length, 2);
  assert.equal(totals.totalCount, 2);
  assert.equal(totals.totalSum, 2000 + 500);

  const key2x2 = logic.buildTubingCartKey(2, 2);
  cart = logic.updateCartEntryByKey(cart, key2x2, 1);
  assert.equal(logic.getCartTotals(cart).totalSum, 4000 + 500);
});

test('formatOrderMessage supports readiness options, optional name, and tubing bundle details', () => {
  let cart = {};
  cart = logic.addOrUpdateCartItem(cart, logic.MENU_ITEMS, 'khychin-meat', 'Печеный', 1);
  cart = logic.addTubingToCart(cart, logic.MENU_ITEMS, 2, 3, 1);
  const { entries } = logic.getCartTotals(cart);

  const msg20 = logic.formatOrderMessage({
    cafeName: logic.CAFE_CONFIG.name,
    cartEntries: entries,
    readiness: '20m',
    pickupTime: '',
    customerName: '',
    comment: '',
  });
  assert.match(msg20, /через 20 минут/);
  assert.doesNotMatch(msg20, /Имя:/);
  assert.match(msg20, /Катание на ватрушках \/ Тюбинг \(2 ватрушки · 3 ч\) — 1 × 3\s000\s₽ = 3\s000\s₽/);
  assert.match(msg20, /Итого: 3\s300\s₽/);

  const msg40Custom = logic.formatOrderMessage({
    cafeName: logic.CAFE_CONFIG.name,
    cartEntries: entries,
    readiness: '40m',
    pickupTime: 'к 16:00',
    customerName: 'Алан',
    comment: '',
  });
  assert.match(msg40Custom, /к 16:00/);
  assert.match(msg40Custom, /Имя: Алан/);

  const msgNow = logic.formatOrderMessage({
    cafeName: logic.CAFE_CONFIG.name,
    cartEntries: entries,
    readiness: 'now',
    pickupTime: 'к 16:00',
    customerName: '',
    comment: '',
  });
  assert.match(msgNow, /Формат: В кафе сейчас/);
});



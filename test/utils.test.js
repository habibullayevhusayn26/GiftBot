const test = require('node:test');
const assert = require('node:assert/strict');
const { isValidCron, normalizeChatId } = require('../src/utils');

test('validates cron expressions', () => {
  assert.equal(isValidCron('0 9 * * *'), true);
  assert.equal(isValidCron('not a cron'), false);
});

test('normalizes numeric and username chat ids', () => {
  assert.equal(normalizeChatId('-100123456789'), '-100123456789');
  assert.equal(normalizeChatId('@sports_channel'), '@sports_channel');
  assert.equal(normalizeChatId('bad chat'), null);
});

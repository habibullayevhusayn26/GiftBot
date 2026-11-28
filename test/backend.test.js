const test = require('node:test');
const assert = require('node:assert/strict');
const express = require('express');
const { START_TEXT, createApplication } = require('../server');

test('start message shows maintenance status and contact', () => {
  assert.match(START_TEXT, /Tez orada qayta ishga tushamiz/);
  assert.match(START_TEXT, /@hozop/);
  assert.match(START_TEXT, /tg-emoji/);
});

test('application exposes health and cron endpoints', async () => {
  const app = express();
  createApplication({ app, bot: null });
  const server = app.listen(0);

  await new Promise((resolve) => server.once('listening', resolve));
  const port = server.address().port;

  try {
    const health = await fetch(`http://127.0.0.1:${port}/api/health`);
    assert.equal(health.status, 200);
    assert.deepEqual(await health.json(), { ok: true });

    const cron = await fetch(`http://127.0.0.1:${port}/cron`);
    assert.equal(cron.status, 200);
    assert.equal(await cron.text(), 'OK');
  } finally {
    await new Promise((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    });
  }
});

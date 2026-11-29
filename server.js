require('dotenv').config();

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');

const { createBot } = require('./src/bot');
const { MongoStore } = require('./src/store');
const { createScheduler } = require('./src/scheduler');
const { TelegramLoginService, validateTelegramInitData } = require('./src/telegram-auth');

async function main() {
  process.env.APP_URL ||= process.env.RENDER_EXTERNAL_URL || '';

  for (const name of ['APP_URL', 'API_TOKEN', 'TELEGRAM_API_ID', 'TELEGRAM_API_HASH', 'MONGODB_URI']) {
    if (!process.env[name]) {
      throw new Error(`${name} is required`);
    }
  }
  if (!/^https:\/\/[^/]+/i.test(process.env.APP_URL)) {
    throw new Error('APP_URL must be a public HTTPS URL');
  }

  const app = express();

  // CSP butunlay o'chirilmasin — mini app telegram-web-app.js ni
  // https://telegram.org dan yuklaydi, shuni ruxsat etamiz.
  app.use(
    helmet({
      contentSecurityPolicy: {
        directives: {
          defaultSrc: ["'self'"],
          scriptSrc: ["'self'", "'unsafe-inline'", 'https://telegram.org'],
          styleSrc: ["'self'", "'unsafe-inline'", 'https://fonts.googleapis.com'],
          fontSrc: ["'self'", 'https://fonts.gstatic.com'],
          connectSrc: ["'self'"],
          imgSrc: ["'self'", 'data:'],
        },
      },
    }),
  );
  app.use(express.json({ limit: '64kb' }));

  // express.json() noto'g'ri JSON kelganda next(err) chaqiradi —
  // buni ushlab, HTML o'rniga JSON javob qaytaramiz.
  app.use((err, _req, res, next) => {
    if (err && err.type === 'entity.parse.failed') {
      return res.status(400).json({ ok: false, error: 'Notoʻgʻri JSON' });
    }
    next(err);
  });

  app.use('/miniapp', express.static(path.join(__dirname, 'public'), { index: 'index.html' }));
  app.get('/', (_req, res) => res.type('text/plain').send('Football UserBot is running'));
  app.get('/api/health', (_req, res) => res.status(200).json({ ok: true, time: new Date().toISOString() }));

  const store = await MongoStore.create(process.env.MONGODB_URI);
  const scheduler = createScheduler({ store });
  const loginService = new TelegramLoginService(store);
  const { bot, setScheduler } = createBot({ store, loginService });
  setScheduler(scheduler);

  function requireTelegramUser(req, res, next) {
    const initData = req.get('X-Telegram-Init-Data');
    if (!initData) {
      return res.status(401).json({ ok: false, error: 'Telegram tasdiqlanishi kerak' });
    }
    const user = validateTelegramInitData(initData, process.env.API_TOKEN);
    if (!user) {
      return res.status(401).json({ ok: false, error: 'Telegram tasdiqlanishi kerak' });
    }
    req.telegramUser = user;
    next();
  }

  // Har bir /api/* route uchun bir xil try/catch takrorlanmasligi uchun
  // umumiy wrapper — xatolik logga yoziladi, javob formati bir xil boʻladi.
  const asyncRoute = (handler) => (req, res, next) => {
    Promise.resolve(handler(req, res, next)).catch((error) => {
      console.error(error);
      res.status(400).json({ ok: false, error: error.message || 'Xatolik yuz berdi' });
    });
  };

  app.post(
    '/api/send-code',
    requireTelegramUser,
    asyncRoute(async (req, res) => {
      const { phone } = req.body || {};
      if (!phone || typeof phone !== 'string') {
        return res.status(400).json({ ok: false, error: 'Telefon raqam notoʻgʻri' });
      }
      await loginService.sendCode(req.telegramUser.id, phone);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/verify-code',
    requireTelegramUser,
    asyncRoute(async (req, res) => {
      const { code } = req.body || {};
      if (!code || typeof code !== 'string') {
        return res.status(400).json({ ok: false, error: 'Kod notoʻgʻri' });
      }
      const result = await loginService.verifyCode(req.telegramUser.id, code);
      res.json({ ok: true, ...result });
    }),
  );

  app.post(
    '/api/verify-password',
    requireTelegramUser,
    asyncRoute(async (req, res) => {
      const { password } = req.body || {};
      if (!password || typeof password !== 'string') {
        return res.status(400).json({ ok: false, error: 'Parol notoʻgʻri' });
      }
      await loginService.verifyPassword(req.telegramUser.id, password);
      res.json({ ok: true });
    }),
  );

  app.post(
    '/api/logout',
    requireTelegramUser,
    asyncRoute(async (req, res) => {
      await loginService.cancel(req.telegramUser.id);
      await store.deleteUser(req.telegramUser.id);
      res.json({ ok: true });
    }),
  );

  // Tushmagan /api/* yoʻllar uchun aniq JSON 404 (Express default HTML sahifasi oʻrniga)
  app.use('/api', (_req, res) => res.status(404).json({ ok: false, error: 'Topilmadi' }));

  // Umumiy fallback error handler (yuqoridagilar ushlamagan xatoliklar uchun)
  // eslint-disable-next-line no-unused-vars
  app.use((err, _req, res, _next) => {
    console.error(err);
    res.status(500).json({ ok: false, error: 'Server xatoligi' });
  });

  const port = Number(process.env.PORT || 3000);
  const server = app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
  });

  await bot.telegram.setMyCommands([
    { command: 'start', description: 'Bosh menyu' },
    { command: 'login', description: 'Telegram akkauntni ulash' },
    { command: 'channels', description: 'Kanallarni tanlash' },
    { command: 'schedule', description: 'Post jadvalini sozlash' },
    { command: 'post', description: 'Hozir post yuborish' },
    { command: 'status', description: 'Bot holatini ko‘rish' },
    { command: 'logout', description: 'Akkauntni uzish' },
  ]);
  await bot.launch({ dropPendingUpdates: true });
  await scheduler.start();

  // SIGINT/SIGTERM ikkalasi ketma-ket kelsa ham shutdown faqat bir marta ishlasin
  let shuttingDown = false;
  const shutdown = async (signal) => {
    if (shuttingDown) return;
    shuttingDown = true;
    console.log(`Shutting down: ${signal}`);
    try {
      scheduler.stop();
      bot.stop(signal);
      await store.close();
    } catch (error) {
      console.error('Shutdown error:', error);
    } finally {
      server.close(() => process.exit(0));
      // server.close() uzoq kutib qolsa, majburan chiqish uchun xavfsizlik to'ri
      setTimeout(() => process.exit(0), 5000).unref();
    }
  };

  process.once('SIGINT', () => shutdown('SIGINT'));
  process.once('SIGTERM', () => shutdown('SIGTERM'));
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}
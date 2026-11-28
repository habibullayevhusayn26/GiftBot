require('dotenv').config();

const path = require('node:path');
const express = require('express');
const helmet = require('helmet');
const { Telegraf } = require('telegraf');

const START_TEXT =
  '<tg-emoji emoji-id="5972185031911677527">👋</tg-emoji> <b>Salom!</b>\n\n' +
  '<tg-emoji emoji-id="5974341895768251637">⏳</tg-emoji> <b>Tez orada qayta ishga tushamiz.</b>\n\n' +
  'Murojaat uchun: <a href="https://t.me/hozop">@hozop</a>';

function createApplication(options = {}) {
  const app = options.app || express();
  const bot = options.bot || (process.env.API_TOKEN ? new Telegraf(process.env.API_TOKEN) : null);

  app.use(helmet({
    contentSecurityPolicy: false,
  }));
  app.use(express.json({ limit: '64kb' }));

  app.get('/cron', (_req, res) => res.type('text/plain').send('OK'));
  app.get('/api/health', (_req, res) => res.status(200).json({ ok: true }));
  app.get('/', (_req, res) => {
    res.sendFile(path.join(__dirname, 'index.html'));
  });

  if (bot) {
    bot.start(async (ctx) => {
      await ctx.reply(START_TEXT, { parse_mode: 'HTML', link_preview_options: { is_disabled: true } });
    });

    bot.catch((error) => {
      console.error('Telegram bot error:', error);
    });
  }

  return { app, bot };
}

async function main() {
  if (!process.env.API_TOKEN) {
    throw new Error('API_TOKEN is required');
  }

  const { app, bot } = createApplication();
  const port = Number(process.env.PORT || 3000);

  await bot.telegram.setMyCommands([{ command: 'start', description: 'Boshlash' }]);

  const server = app.listen(port, () => {
    console.log(`Server listening on port ${port}`);
  });

  const shutdown = async () => {
    server.close();
    bot.stop('shutdown');
  };

  process.once('SIGINT', shutdown);
  process.once('SIGTERM', shutdown);

  bot.launch({ dropPendingUpdates: true }).catch((error) => {
    console.error('Failed to start Telegram polling:', error);
  });
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error);
    process.exitCode = 1;
  });
}

module.exports = {
  START_TEXT,
  createApplication,
};

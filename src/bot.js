const { Telegraf, Markup } = require('telegraf');
const { Api, TelegramClient } = require('teleproto');
const { StringSession } = require('teleproto/sessions');
const { isValidCron, normalizeChatId } = require('./utils');

function adminOnly(userId) {
  const ids = (process.env.ADMIN_IDS || '').split(',').map((id) => id.trim()).filter(Boolean);
  return ids.length === 0 || ids.includes(String(userId));
}

function createBot({ store, loginService }) {
  const bot = new Telegraf(process.env.API_TOKEN);
  const loginStates = new Map();
  let scheduler = null;
  const appUrl = `${process.env.APP_URL.replace(/\/+$/, '')}/miniapp`;

  function setScheduler(value) {
    scheduler = value;
  }

  async function createClient(session = '') {
    const client = new TelegramClient(
      new StringSession(session),
      Number(process.env.TELEGRAM_API_ID),
      process.env.TELEGRAM_API_HASH,
      { connectionRetries: 5 },
    );
    await client.connect();
    return client;
  }

  async function mainMenu(ctx) {
    await ctx.reply(
      '⚽ <b>Futbol post bot</b>\n\nMenyudan amalni tanlang:',
      {
        parse_mode: 'HTML',
        ...Markup.keyboard([
          ['💬 Chatlar', '🕒 Jadval'],
          ['📰 Hozir post qilish', '🚪 Akkauntni uzish'],
        ]).resize(),
      },
    );
  }

  bot.start(async (ctx) => {
    const user = await store.getUser(ctx.from.id);
    if (user?.session) {
      await mainMenu(ctx);
      return;
    }
    await ctx.reply(
      '⚽ <b>Futbol post bot</b>\n\nAkkauntni Mini App orqali ulashing:',
      {
        parse_mode: 'HTML',
        ...Markup.inlineKeyboard([
          [Markup.button.webApp('Akkauntni ulash', appUrl)],
        ]),
      },
    );
  });
  bot.command('login', async (ctx) => {
    if (!adminOnly(ctx.from.id)) return ctx.reply('Bu botda foydalanish uchun ruxsat yo‘q.');
    await ctx.reply('Akkauntni Mini App ichida ulang:', Markup.inlineKeyboard([
      [Markup.button.webApp('Akkauntni ulash', appUrl)],
    ]));
  });
  bot.command('logout', async (ctx) => {
    await store.deleteUser(ctx.from.id);
    if (scheduler) scheduler.remove(ctx.from.id);
    await ctx.reply('Akkaunt sessiyasi o‘chirildi.');
    await ctx.reply('Akkauntni qayta ulash:', Markup.inlineKeyboard([
      [Markup.button.webApp('Akkauntni ulash', appUrl)],
    ]));
  });

  bot.hears('🔐 Akkaunt ulash', (ctx) => ctx.reply('/login'));
  bot.hears('💬 Chatlar', async (ctx) => {
    const user = await store.getUser(ctx.from.id);
    if (!user?.session) return ctx.reply('Avval /login buyrug‘i bilan akkauntni ulang.');

    let client;
    try {
      const session = user.session;
      client = await createClient(session);
      const dialogs = await client.getDialogs({ limit: 100 });
      const chats = dialogs
        .filter((dialog) => Boolean(dialog.entity?.id) && (dialog.isGroup || dialog.isChannel))
        .slice(0, 20);

      if (!chats.length) return ctx.reply('Hech qanday guruh yoki kanal topilmadi.');

      const buttons = chats.map((dialog) => {
        const title = (dialog.title || dialog.name || 'Chat').slice(0, 42);
        return [Markup.button.callback(title, `chat:${String(dialog.entity.id)}`)];
      });
      await ctx.reply('Post yuboriladigan chatni tanlang:', Markup.inlineKeyboard(buttons));
    } catch (error) {
      await ctx.reply(`Chatlar olinmadi: ${error.message}`);
    } finally {
      if (client) await client.disconnect();
    }
  });
  bot.hears('🕒 Jadval', (ctx) => ctx.reply(
    'Cron formatida jadval yuboring:\n\n'
    + 'Har kuni 09:00 → `0 9 * * *`\n'
    + 'Har 30 daqiqa → `*/30 * * * *`\n\n'
    + 'Misol: /schedule 0 9 * * *',
    { parse_mode: 'Markdown' },
  ));
  bot.hears('📰 Hozir post qilish', (ctx) => ctx.reply('/post'));
  bot.hears('🚪 Akkauntni uzish', (ctx) => ctx.reply('/logout'));

  bot.command('schedule', async (ctx) => {
    const expression = ctx.message.text.replace(/^\/schedule(?:@\S+)?\s*/, '').trim();
    if (!isValidCron(expression)) return ctx.reply('Noto‘g‘ri cron. Masalan: /schedule 0 9 * * *');
    await store.saveUser(ctx.from.id, { schedule: expression });
    if (scheduler) scheduler.add(ctx.from.id, expression);
    await ctx.reply(`Jadval saqlandi: ${expression}\nVaqt zonasi: Asia/Tashkent`);
  });

  bot.command('post', async (ctx) => {
    if (scheduler) await scheduler.runUser(ctx.from.id);
    await ctx.reply('Avtomatik post vazifasi ishga tushirildi.');
  });

  bot.action(/chat:(.+)/, async (ctx) => {
    const chatId = normalizeChatId(ctx.match[1]);
    if (!chatId) return ctx.answerCbQuery('Noto‘g‘ri chat');
    const user = await store.getUser(ctx.from.id);
    const selected = user?.selectedChats || [];
    const next = selected.includes(chatId)
      ? selected.filter((id) => id !== chatId)
      : [...selected, chatId];
    await store.saveUser(ctx.from.id, { selectedChats: next });
    await ctx.answerCbQuery(next.includes(chatId) ? 'Chat tanlandi' : 'Chat olib tashlandi');
  });

  bot.on('web_app_data', async (ctx) => {
    try {
      const raw = ctx.webAppData?.data;
      const payload = JSON.parse(typeof raw === 'string' ? raw : '{}');
      if (payload.action !== 'account_linked') return;
    } catch {
      return;
    }

    const user = await store.getUser(ctx.from.id);
    if (!user?.session) {
      await ctx.reply('Akkaunt ulanmadi. Iltimos, qayta urinib ko‘ring.');
      return;
    }
    await ctx.reply('✅ Akkaunt muvaffaqiyatli ulandi!');
    await mainMenu(ctx);
  });

  bot.on('text', async (ctx, next) => {
    const state = loginStates.get(ctx.from.id);
    if (!state) return next();

    const text = ctx.message.text.trim();
    if (text === '/cancel') {
      loginStates.delete(ctx.from.id);
      return ctx.reply('Login bekor qilindi.');
    }

    if (state.step === 'phone') {
      if (!/^\+\d{8,15}$/.test(text)) return ctx.reply('Telefon +998901234567 formatida bo‘lishi kerak.');
      loginStates.set(ctx.from.id, { step: 'code', phone: text });
      try {
        const client = await createClient();
        const sent = await client.sendCode(
          { apiId: Number(process.env.TELEGRAM_API_ID), apiHash: process.env.TELEGRAM_API_HASH },
          text,
        );
        state.client = client;
        state.codeHash = sent.phoneCodeHash;
        loginStates.set(ctx.from.id, state);
        await ctx.reply('Telegramdan kelgan kodni yuboring.');
      } catch (error) {
        loginStates.delete(ctx.from.id);
        await ctx.reply(`Kod yuborib bo‘lmadi: ${error.message}`);
      }
      return;
    }

    if (state.step === 'code') {
      try {
        await state.client.invoke(new Api.auth.SignIn({
          phoneNumber: state.phone,
          phoneCodeHash: state.codeHash,
          phoneCode: text,
        }));
        await saveSession(ctx, state.client);
      } catch (error) {
        if (error?.errorMessage === 'SESSION_PASSWORD_NEEDED'
          || error?.className === 'SessionPasswordNeededError') {
          state.step = 'password';
          loginStates.set(ctx.from.id, state);
          await ctx.reply('2FA parolingizni yuboring.');
        } else {
          loginStates.delete(ctx.from.id);
          await ctx.reply(`Login xatosi: ${error.message}`);
        }
      }
      return;
    }

    if (state.step === 'password') {
      try {
        await state.client.signInWithPassword(
          { apiId: Number(process.env.TELEGRAM_API_ID), apiHash: process.env.TELEGRAM_API_HASH },
          {
            password: async () => text,
            onError: async (error) => {
              throw error;
            },
          },
        );
        await saveSession(ctx, state.client);
      } catch (error) {
        await ctx.reply(`2FA paroli noto‘g‘ri: ${error.message}`);
      }
    }
  });

  async function saveSession(ctx, client) {
    if (!await client.isUserAuthorized()) throw new Error('Akkaunt tasdiqlanmadi');
    const session = client.session.save();
    await store.saveUser(ctx.from.id, {
      session,
    });
    await client.disconnect();
    loginStates.delete(ctx.from.id);
    await ctx.reply('Akkaunt muvaffaqiyatli ulandi.');
  }

  bot.catch((error) => console.error('Telegram bot error:', error));

  return { bot, setScheduler };
}

module.exports = { createBot };

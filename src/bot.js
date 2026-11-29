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
  const publicUrl = process.env.APP_URL || process.env.RENDER_EXTERNAL_URL;
  const appUrl = `${publicUrl.replace(/\/+$/, '')}/miniapp`;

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
          ['📢 Kanallar', '🕒 Jadval'],
          ['📰 Hozir post qilish', '📊 Holat'],
          ['🚪 Akkauntni uzish'],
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
    await ctx.reply(
      'Akkauntni uzmoqchisiz?',
      Markup.inlineKeyboard([
        [Markup.button.callback('Ha, uzish', 'logout_confirm')],
        [Markup.button.callback('Bekor qilish', 'logout_cancel')],
      ]),
    );
  });
  bot.action('logout_confirm', async (ctx) => {
    await store.deleteUser(ctx.from.id);
    if (scheduler) scheduler.remove(ctx.from.id);
    await ctx.answerCbQuery('Akkaunt uzildi');
    await ctx.editMessageText('Akkaunt sessiyasi o‘chirildi.');
    await ctx.reply('Akkauntni qayta ulash:', Markup.inlineKeyboard([
      [Markup.button.webApp('Akkauntni ulash', appUrl)],
    ]));
  });
  bot.action('logout_cancel', async (ctx) => {
    await ctx.answerCbQuery('Bekor qilindi');
    await ctx.editMessageText('Akkaunt ulangan holda qoldi.');
  });
  bot.hears('🚪 Akkauntni uzish', (ctx) => ctx.reply(
    'Akkauntni uzmoqchisiz?',
    Markup.inlineKeyboard([
      [Markup.button.callback('Ha, uzish', 'logout_confirm')],
      [Markup.button.callback('Bekor qilish', 'logout_cancel')],
    ]),
  ));

  bot.hears('🔐 Akkaunt ulash', (ctx) => ctx.reply('/login'));
  async function showOwnedChannels(ctx, edit = false) {
    const user = await store.getUser(ctx.from.id);
    if (!user?.session) return ctx.reply('Avval /login buyrug‘i bilan akkauntni ulang.');

    let client;
    try {
      const session = user.session;
      client = await createClient(session);
      const dialogs = await client.getDialogs({ limit: 100 });
      const chats = dialogs
        .filter((dialog) => {
          const entity = dialog.entity;
          if (!entity?.id || !entity.broadcast) return false;
          const canPost = entity.creator === true
            || entity.adminRights?.postMessages === true;
          return !entity.left && canPost;
        })
        .map((dialog) => {
          const entity = dialog.entity;
          return {
            id: entity.username
              ? `@${entity.username}`
              : `-100${String(entity.id).replace(/^-100/, '')}`,
            title: dialog.title || entity.title || 'Nomsiz kanal',
          };
        })
        .filter((channel, index, list) => list.findIndex((item) => item.id === channel.id) === index)
        .slice(0, 30);

      if (!chats.length) {
        const text = 'Sizda post yuborish huquqi bor kanal topilmadi.\n\nAvval kanalga administrator sifatida qo‘shiling.';
        if (edit) return ctx.editMessageText(text);
        return ctx.reply(text);
      }

      const selected = user.selectedChats || [];
      const topics = user.channelTopics || {};
      const topicNames = {
        barcelona: 'Barcelona',
        realmadrid: 'Real Madrid',
        general: 'Umumiy',
      };
      const buttons = chats.map((channel) => {
        const checked = selected.includes(channel.id);
        const topic = topicNames[topics[channel.id]] || 'Umumiy';
        const title = `${checked ? '✅ ' : '▫️ '}${channel.title}${checked ? ` · ${topic}` : ''}`.slice(0, 64);
        return [Markup.button.callback(title, `channel:${channel.id}`)];
      });
      buttons.push([
        Markup.button.callback('Yangilash', 'channels_refresh'),
        Markup.button.callback('Tayyor', 'channels_done'),
      ]);
      const text = 'Post yuboriladigan kanallaringizni tanlang:\n\n✅ — tanlangan';
      if (edit) {
        await ctx.editMessageText(text, Markup.inlineKeyboard(buttons));
      } else {
        await ctx.reply(text, Markup.inlineKeyboard(buttons));
      }
    } catch (error) {
      await ctx.reply(`Kanallar olinmadi: ${error.message}`);
    } finally {
      if (client) await client.disconnect();
    }
  }

  bot.hears('📢 Kanallar', (ctx) => showOwnedChannels(ctx));
  bot.command('channels', (ctx) => showOwnedChannels(ctx));
  async function showSchedule(ctx, edit = false) {
    const user = await store.getUser(ctx.from.id);
    const current = user?.schedule || 'Jadval belgilanmagan';
    const text = `Hozirgi jadval: <b>${current}</b>\n\nVaqt zonasi: Asia/Tashkent`;
    const keyboard = Markup.inlineKeyboard([
      [Markup.button.callback('Har 1 daqiqa', 'schedule:* * * * *')],
      [Markup.button.callback('Har kuni 09:00', 'schedule:0 9 * * *')],
      [Markup.button.callback('Har kuni 12:00', 'schedule:0 12 * * *')],
      [Markup.button.callback('Har kuni 18:00', 'schedule:0 18 * * *')],
      [Markup.button.callback('Har 30 daqiqa', 'schedule:*/30 * * * *')],
      [Markup.button.callback('Jadvalni to‘xtatish', 'schedule:off')],
    ]);
    if (edit) return ctx.editMessageText(text, { parse_mode: 'HTML', ...keyboard });
    await ctx.reply(text, { parse_mode: 'HTML', ...keyboard });
  }

  bot.hears('🕒 Jadval', (ctx) => showSchedule(ctx));
  bot.command('schedule', async (ctx) => {
    const expression = ctx.message.text.replace(/^\/schedule(?:@\S+)?\s*/, '').trim();
    if (!expression) return showSchedule(ctx);
    if (!isValidCron(expression)) return ctx.reply('Noto‘g‘ri cron. Masalan: 0 9 * * *');
    await store.saveUser(ctx.from.id, { schedule: expression });
    if (scheduler) scheduler.add(ctx.from.id, expression);
    await ctx.reply(`✅ Jadval saqlandi: ${expression}\nVaqt zonasi: Asia/Tashkent`);
  });

  bot.action(/^schedule:(.+)$/, async (ctx) => {
    const expression = ctx.match[1];
    if (expression === 'off') {
      await store.saveUser(ctx.from.id, { schedule: null });
      if (scheduler) scheduler.remove(ctx.from.id);
      await ctx.answerCbQuery('Jadval to‘xtatildi');
      await ctx.editMessageText('Jadval to‘xtatildi.');
      return;
    }
    await store.saveUser(ctx.from.id, { schedule: expression });
    if (scheduler) scheduler.add(ctx.from.id, expression);
    await ctx.answerCbQuery('Jadval saqlandi');
    await ctx.editMessageText(`✅ Jadval saqlandi: ${expression}\nVaqt zonasi: Asia/Tashkent`);
  });
  bot.command('post', async (ctx) => {
    if (!scheduler) return ctx.reply('Post tizimi hali tayyor emas.');
    await ctx.reply('Post vazifasi tekshirilmoqda...');
    const result = await scheduler.runUser(ctx.from.id);
    if (!result?.ok) return ctx.reply(`❌ ${result?.reason || 'Post yuborilmadi'}`);
    await ctx.reply(result.sentCount
      ? '✅ Yangi post kerakli kanallarga yuborildi.'
      : `ℹ️ ${result.reason}`);
  });
  bot.hears('📰 Hozir post qilish', async (ctx) => {
    if (!scheduler) return ctx.reply('Post tizimi hali tayyor emas.');
    await ctx.reply('Post vazifasi tekshirilmoqda...');
    const result = await scheduler.runUser(ctx.from.id);
    if (!result?.ok) return ctx.reply(`❌ ${result?.reason || 'Post yuborilmadi'}`);
    await ctx.reply(result.sentCount
      ? '✅ Yangi post kerakli kanallarga yuborildi.'
      : `ℹ️ ${result.reason}`);
  });
  async function showStatus(ctx) {
    const status = await store.getStatus(ctx.from.id);
    const topicNames = { barcelona: 'FC Barcelona', realmadrid: 'Real Madrid', general: 'Umumiy' };
    const topics = Object.values(status.topics).map((topic) => topicNames[topic] || 'Umumiy');
    const uniqueTopics = [...new Set(topics)];
    await ctx.reply(
      '<b>Bot holati</b>\n\n'
      + `Akkaunt: ${status.linked ? '✅ Ulangan' : '❌ Ulashmagan'}\n`
      + `Kanallar: ${status.channels} ta\n`
      + `Jadval: ${status.schedule || 'Oʻchiq'}\n`
      + `Mavzular: ${uniqueTopics.join(', ') || 'Belgilanmagan'}`,
      { parse_mode: 'HTML' },
    );
  }
  bot.hears('📊 Holat', (ctx) => showStatus(ctx));
  bot.command('status', (ctx) => showStatus(ctx));

  bot.action(/channel:(.+)/, async (ctx) => {
    const chatId = normalizeChatId(ctx.match[1]);
    if (!chatId) return ctx.answerCbQuery('Noto‘g‘ri kanal');
    const user = await store.getUser(ctx.from.id);
    const selected = user?.selectedChats || [];
    const next = selected.includes(chatId)
      ? selected.filter((id) => id !== chatId)
      : [...selected, chatId];
    await store.saveUser(ctx.from.id, { selectedChats: next });
    await ctx.answerCbQuery(next.includes(chatId) ? 'Kanal tanlandi' : 'Kanal olib tashlandi');
    if (next.includes(chatId)) {
      await ctx.reply(
        'Bu kanalga qaysi mavzudagi xabarlar yuborilsin?',
        Markup.inlineKeyboard([
          [Markup.button.callback('FC Barcelona', `topic:barcelona:${chatId}`)],
          [Markup.button.callback('Real Madrid', `topic:realmadrid:${chatId}`)],
          [Markup.button.callback('Umumiy', `topic:general:${chatId}`)],
        ]),
      );
    }
    await showOwnedChannels(ctx, true);
  });

  bot.action(/topic:(barcelona|realmadrid|general):(.+)/, async (ctx) => {
    const [, topic, chatId] = ctx.match;
    if (!normalizeChatId(chatId)) return ctx.answerCbQuery('Noto‘g‘ri kanal');
    await store.setChannelTopic(ctx.from.id, chatId, topic);
    const names = {
      barcelona: 'FC Barcelona',
      realmadrid: 'Real Madrid',
      general: 'Umumiy',
    };
    await ctx.answerCbQuery(`${names[topic]} tanlandi`);
    await ctx.editMessageText(`✅ Kanal mavzusi saqlandi: ${names[topic]}`);
  });

  bot.action('channels_refresh', async (ctx) => {
    await ctx.answerCbQuery('Yangilanmoqda');
    await showOwnedChannels(ctx, true);
  });

  bot.action('channels_done', async (ctx) => {
    const user = await store.getUser(ctx.from.id);
    const count = user?.selectedChats?.length || 0;
    await ctx.answerCbQuery();
    await ctx.editMessageText(
      count
        ? `✅ ${count} ta kanal tanlandi.`
        : 'Hali kanal tanlanmagan.',
    );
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

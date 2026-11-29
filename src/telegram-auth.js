const crypto = require('node:crypto');
const { Api, TelegramClient } = require('teleproto');
const { StringSession } = require('teleproto/sessions');

function validateTelegramInitData(initData, botToken) {
  if (!initData || !botToken) return null;
  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash) return null;

  const authDate = Number(params.get('auth_date'));
  if (!Number.isFinite(authDate)) return null;
  if (Math.floor(Date.now() / 1000) - authDate > 24 * 60 * 60) return null;

  params.delete('hash');
  const dataCheckString = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([key, value]) => `${key}=${value}`)
    .join('\n');

  const secret = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const calculated = crypto.createHmac('sha256', secret).update(dataCheckString).digest('hex');
  if (!crypto.timingSafeEqual(Buffer.from(calculated), Buffer.from(hash))) return null;

  try {
    const user = JSON.parse(params.get('user') || '{}');
    if (!Number.isFinite(Number(user.id))) return null;
    return user;
  } catch {
    return null;
  }
}

class TelegramLoginService {
  constructor(store) {
    this.store = store;
    this.states = new Map();
  }

  createClient(session = '') {
    const client = new TelegramClient(
      new StringSession(session),
      Number(process.env.TELEGRAM_API_ID),
      process.env.TELEGRAM_API_HASH,
      { connectionRetries: 5 },
    );
    return client;
  }

  async sendCode(userId, phone) {
    if (!/^\+\d{8,15}$/.test(phone)) throw new Error('Telefon raqami noto‘g‘ri');
    await this.cancel(userId);
    const client = this.createClient();
    await client.connect();
    const sent = await client.sendCode(
      { apiId: Number(process.env.TELEGRAM_API_ID), apiHash: process.env.TELEGRAM_API_HASH },
      phone,
    );
    this.states.set(String(userId), {
      step: 'code',
      phone,
      codeHash: sent.phoneCodeHash,
      client,
    });
  }

  async verifyCode(userId, code) {
    const state = this.states.get(String(userId));
    if (!state) throw new Error('Avval telefon raqamini tasdiqlang');
    if (!/^\d{5,6}$/.test(code)) throw new Error('Kod noto‘g‘ri');

    try {
      await state.client.invoke(new Api.auth.SignIn({
        phoneNumber: state.phone,
        phoneCodeHash: state.codeHash,
        phoneCode: code,
      }));
      await this.saveSession(userId, state.client);
    } catch (error) {
      if (error?.errorMessage === 'SESSION_PASSWORD_NEEDED'
        || error?.className === 'SessionPasswordNeededError') {
        state.step = 'password';
        return { passwordRequired: true };
      }
      throw error;
    }
  }

  async verifyPassword(userId, password) {
    const state = this.states.get(String(userId));
    if (!state || state.step !== 'password') throw new Error('Avval tasdiqlash kodini kiriting');
    await state.client.signInWithPassword(
      { apiId: Number(process.env.TELEGRAM_API_ID), apiHash: process.env.TELEGRAM_API_HASH },
      {
        password: async () => password,
        onError: async (error) => {
          throw error;
        },
      },
    );
    await this.saveSession(userId, state.client);
  }

  async saveSession(userId, client) {
    if (!await client.isUserAuthorized()) throw new Error('Akkaunt tasdiqlanmadi');
    await this.store.saveUser(userId, { session: client.session.save() });
    await client.disconnect();
    this.states.delete(String(userId));
  }

  async cancel(userId) {
    const state = this.states.get(String(userId));
    if (state?.client) await state.client.disconnect();
    this.states.delete(String(userId));
  }
}

module.exports = { TelegramLoginService, validateTelegramInitData };

const cron = require('node-cron');
const { TelegramClient } = require('teleproto');
const { StringSession } = require('teleproto/sessions');
const { fetchLatest, formatArticle } = require('./news');

class Scheduler {
  constructor(store) {
    this.store = store;
    this.tasks = new Map();
  }

  async start() {
    const users = await this.store.users().find({}).toArray();
    for (const user of users) {
      if (user.schedule && user.session) this.add(user.userId, user.schedule);
    }
  }

  add(userId, expression) {
    this.remove(userId);
    if (!cron.validate(expression)) return false;
    const task = cron.schedule(expression, () => this.runUser(userId), {
      timezone: 'Asia/Tashkent',
    });
    this.tasks.set(Number(userId), task);
    return true;
  }

  remove(userId) {
    const task = this.tasks.get(Number(userId));
    if (task) task.stop();
    this.tasks.delete(Number(userId));
  }

  stop() {
    for (const task of this.tasks.values()) task.stop();
    this.tasks.clear();
  }

  async runUser(userId) {
    const user = await this.store.getUser(userId);
    if (!user?.session) return { ok: false, reason: 'Akkaunt ulanmagan' };
    if (!user.selectedChats?.length) return { ok: false, reason: 'Hali kanal tanlanmagan' };

    const session = user.session;

    const client = new TelegramClient(
      new StringSession(session),
      Number(process.env.TELEGRAM_API_ID),
      process.env.TELEGRAM_API_HASH,
      { connectionRetries: 5 },
    );

    try {
      await client.connect();
      const articles = await fetchLatest(10);
      let sentCount = 0;
      let publishedCount = 0;
      let topicMissCount = 0;
      for (const article of articles) {
        if (await this.store.wasPublished(userId, article.link)) {
          publishedCount++;
          continue;
        }

        let sent = false;
        for (const chatId of user.selectedChats) {
          const topic = user.channelTopics?.[chatId] || 'general';
          const title = article.title.toLocaleLowerCase();
          if (topic === 'barcelona'
            && !title.includes('barcelona')
            && !title.includes('barselona')) {
            topicMissCount++;
            continue;
          }
          if (topic === 'realmadrid'
            && !title.includes('real madrid')
            && !title.includes('realmadrid')) {
            topicMissCount++;
            continue;
          }
          let media = null;
          if (article.image) {
            try {
              const response = await fetch(article.image);
              if (response.ok) media = Buffer.from(await response.arrayBuffer());
            } catch (error) {
              console.warn(`Image download failed: ${error.message}`);
            }
          }
          await client.sendMessage(chatId, {
            message: formatArticle(article),
            parseMode: 'html',
            file: media || undefined,
            linkPreview: true,
          });
          sent = true;
        }
        if (sent) {
          await this.store.markPublished(userId, article.link);
          sentCount = 1;
          break;
        }
      }
      if (!sentCount) {
        if (!articles.length) {
          return { ok: true, sentCount: 0, reason: 'RSS manbalardan yangilik olinmadi' };
        }
        if (publishedCount === articles.length) {
          return { ok: true, sentCount: 0, reason: 'Barcha olingan yangiliklar oldin yuborilgan' };
        }
        if (topicMissCount) {
          return { ok: true, sentCount: 0, reason: 'Yangi yangilik bor, lekin tanlangan klub filteriga mos emas' };
        }
        return { ok: true, sentCount: 0, reason: 'Yangi mos yangilik topilmadi' };
      }
      return { ok: true, sentCount };
    } catch (error) {
      console.error(`Scheduled post failed for ${userId}:`, error.message);
      return { ok: false, reason: error.message };
    } finally {
      await client.disconnect();
    }
  }
}

function createScheduler({ store }) {
  return new Scheduler(store);
}

module.exports = { createScheduler, Scheduler };

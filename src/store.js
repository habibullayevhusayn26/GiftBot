const { MongoClient } = require('mongodb');

class MongoStore {
  constructor(client) {
    this.client = client;
    this.db = client.db();
  }

  static async create(uri) {
    const client = new MongoClient(uri);
    await client.connect();
    return new MongoStore(client);
  }

  users() {
    return this.db.collection('users');
  }

  async getUser(userId) {
    return this.users().findOne({ userId: Number(userId) });
  }

  async saveUser(userId, patch) {
    await this.users().updateOne(
      { userId: Number(userId) },
      { $set: { ...patch, updatedAt: new Date() }, $setOnInsert: { createdAt: new Date() } },
      { upsert: true },
    );
  }

  async deleteUser(userId) {
    await this.users().deleteOne({ userId: Number(userId) });
  }

  async getStatus(userId) {
    const user = await this.getUser(userId);
    return {
      linked: Boolean(user?.session),
      channels: user?.selectedChats?.length || 0,
      schedule: user?.schedule || null,
      topics: user?.channelTopics || {},
    };
  }

  published() {
    return this.db.collection('published');
  }

  async wasPublished(userId, link) {
    return Boolean(await this.published().findOne({ userId: Number(userId), link }));
  }

  async markPublished(userId, link) {
    await this.published().updateOne(
      { userId: Number(userId), link },
      { $set: { publishedAt: new Date() } },
      { upsert: true },
    );
  }

  async setChannelTopic(userId, channelId, topic) {
    await this.users().updateOne(
      { userId: Number(userId) },
      {
        $set: {
          [`channelTopics.${channelId}`]: topic,
          updatedAt: new Date(),
        },
      },
    );
  }

  async close() {
    await this.client.close();
  }
}

module.exports = { MongoStore };

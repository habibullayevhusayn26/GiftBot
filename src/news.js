const Parser = require('rss-parser');
const cheerio = require('cheerio');

const FEEDS = [
  ['Daryo Sport', 'https://daryo.uz/category/sport/feed'],
  ['Kun.uz Sport', 'https://kun.uz/uz/news/category/sport/rss'],
  ['UzFootball', 'https://uzfootball.uz/rss.xml'],
  ['PFL Uzbekistan', 'https://pfl.uz/feed'],
  ['Championat.asia', 'https://championat.asia/uz/rss'],
  ['Sport.uz', 'https://sport.uz/uz/rss'],
  ['Gazeta.uz Sport', 'https://www.gazeta.uz/uz/rss/sport'],
];

const parser = new Parser({
  timeout: 15000,
  headers: { 'User-Agent': 'Football-UserBot/1.0' },
});

async function fetchLatest(limit = 5) {
  const articles = [];

  await Promise.allSettled(FEEDS.map(async ([source, url]) => {
    try {
      const feed = await parser.parseURL(url);
      for (const item of feed.items || []) {
        const $ = item['content:encoded'] ? cheerio.load(item['content:encoded']) : cheerio.load(item.content || item.summary || '');
        const image = item.enclosure?.url
          || $('img').first().attr('src')
          || item['media:content']?.$?.url
          || null;
        articles.push({
          source,
          title: (item.title || '').trim(),
          link: item.link || '',
          image,
          publishedAt: item.isoDate ? new Date(item.isoDate) : new Date(0),
        });
      }
    } catch (error) {
      console.error(`RSS failed: ${source}`, error.message);
    }
  }));

  return articles
    .filter((item) => item.title && item.link)
    .sort((a, b) => b.publishedAt - a.publishedAt)
    .slice(0, limit);
}

function formatArticle(article) {
  return `⚽ <b>${article.title}</b>\n\n` +
    `📰 ${article.source}\n` +
    `🔗 ${article.link}`;
}

module.exports = { FEEDS, fetchLatest, formatArticle };

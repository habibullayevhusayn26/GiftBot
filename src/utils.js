const cron = require('node-cron');

function isValidCron(value) {
  return typeof value === 'string' && cron.validate(value);
}

function normalizeChatId(value) {
  const text = String(value).trim();
  if (/^-?\d+$/.test(text)) return text;
  if (/^@[a-zA-Z][\w]{4,31}$/.test(text)) return text;
  return null;
}

module.exports = { isValidCron, normalizeChatId };

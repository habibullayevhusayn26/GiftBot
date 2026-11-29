# Telegram Football UserBot

Node.js 24 loyihasi foydalanuvchi Telegram akkauntini session orqali ulaydi,
belgilangan chatlarga futbol yangiliklarini cron jadvali bo‘yicha yuboradi.

## Ishga tushirish

1. https://my.telegram.org saytida `API_ID` va `API_HASH` oling.
2. BotFather’da `API_TOKEN` yarating.
3. MongoDB database yarating.
4. `.env.example` asosida `.env` to‘ldiring.
5. O‘rnatish va ishga tushirish:

```sh
npm install
npm start
```

## Asosiy buyruqlar

- `/login` — telefon va Telegram kodini ulash
- `/logout` — sessiyani o‘chirish
- `/schedule 0 9 * * *` — har kuni 09:00 Toshkent vaqti
- `/post` — yangilikni hozir yuborish

## Xavfsizlik

Telegram sessioni MongoDB’da saqlanadi. Loyihadan faqat akkaunt egasi roziligi va
Telegram qoidalariga mos holda foydalaning.

## Telegram Mini App

`APP_URL` botning public HTTPS manziliga teng bo‘lishi kerak, masalan:

```text
APP_URL=https://your-service.onrender.com
```

Mini App `/miniapp` manzilida ochiladi. `/start` va `/login` buyruqlarida
Web App tugmasi ko‘rinadi. Mini App ichidagi login Telegram `initData` imzosini
tasdiqlaydi va telefon, kod hamda 2FA parolini server API orqali uzatadi.

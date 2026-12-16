// === ПОДКЛЮЧЕНИЕ МОДУЛЕЙ ===
const express = require('express');           // Веб-фреймворк для создания сервера
const fs = require('fs');                      // Работа с файловой системой (для отзывов)
const path = require('path');                  // Работа с путями к файлам
const axios = require('axios');                // HTTP-клиент для запросов к Telegram API
const https = require('https');                // HTTPS-модуль для безопасных соединений

// === НАСТРОЙКА EXPRESS ===
const app = express();                         // Создаём экземпляр приложения
const PORT = process.env.PORT || 3000;                             // Порт, на котором будет работать сервер

// Middleware: разрешаем принимать JSON в теле запроса
app.use(express.json());

// Middleware: раздаём статические файлы (HTML, CSS, картинки) из текущей папки
app.use(express.static(__dirname));

// === CORS НАСТРОЙКИ ===
// Разрешаем браузеру делать запросы с других источников (нужно для fetch)
app.use((req, res, next) => {
res.setHeader('Access-Control-Allow-Origin', '*');                    // Разрешаем любые домены
res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');  // Разрешённые методы
res.setHeader('Access-Control-Allow-Headers', 'Content-Type');        // Разрешённые заголовки

// Обработка preflight-запросов (OPTIONS)
if (req.method === 'OPTIONS') return res.sendStatus(200);
next(); // Передаём управление дальше
});

// ============================================================================
// 📝 БЛОК: ОТЗЫВЫ (работа с файлом reviews.json)
// ============================================================================

const REVIEWS_FILE = path.join(__dirname, 'reviews.json'); // Путь к файлу с отзывами

// Если файла нет — создаём пустой массив
if (!fs.existsSync(REVIEWS_FILE)) fs.writeFileSync(REVIEWS_FILE, '[]');

// Функция: прочитать отзывы из файла
function readReviews() {
try {
return JSON.parse(fs.readFileSync(REVIEWS_FILE, 'utf8'));
} catch (e) {
return []; // Если ошибка — вернуть пустой массив
}
}

// 📡 GET /reviews — получить все отзывы
app.get('/reviews', (req, res) => res.json(readReviews()));

// 📡 POST /reviews — добавить новый отзыв
app.post('/reviews', (req, res) => {
try {
const { name, stars, text } = req.body; // Достаём данные из запроса

// Проверка: все ли поля заполнены
if (!name || !text || !stars) return res.status(400).json({ error: 'Ошибка данных' });

const reviews = readReviews(); // Читаем текущие отзывы

// Добавляем новый отзыв в начало массива
reviews.unshift({
id: Date.now(),                    // Уникальный ID = текущее время
name, stars, text,
date: new Date().toLocaleDateString() // Дата в формате ДД.ММ.ГГГГ
});

// Сохраняем обновлённый массив обратно в файл
fs.writeFileSync(REVIEWS_FILE, JSON.stringify(reviews, null, 2));

res.json({ success: true }); // Отправляем успех клиенту
} catch (e) {
res.status(500).json({ error: 'Server Error' }); // Ошибка сервера
}
});

// ============================================================================
// 📱 БЛОК: TELEGRAM BOT (отправка уведомлений)
// ============================================================================

// 🔐 Данные вашего бота (никому не показывайте токен!)
const BOT_TOKEN = process.env.BOT_TOKEN;
const CHAT_ID = process.env.CHAT_ID; // ID чата, куда будут приходить сообщения

// 🌐 Список IP-адресов серверов Telegram (для обхода блокировок в РФ)
// Если один не работает, пробуем следующий
const TG_IPS = [
'149.154.167.220',
'149.154.167.199',
'149.154.167.215',
'91.108.4.10',
'91.108.4.11',
'91.108.4.12',
'149.154.167.200',
'149.154.167.201'
];

// 🔒 HTTPS-агент: игнорирует ошибки SSL (нужно для подключения по прямому IP)
// keepAlive: true — переиспользует соединения для скорости
const httpsAgent = new https.Agent({
rejectUnauthorized: false,
keepAlive: true
});

// 🔄 Функция: отправка сообщения в Telegram с перебором IP-адресов
async function sendToTelegram(text) {
let lastError; // Сохраняем последнюю ошибку, если все попытки провалятся

// Перебираем все IP из списка
for (const ip of TG_IPS) {
const url = `https://${ip}/bot${BOT_TOKEN}/sendMessage`;
console.log(`🔄 Пробуем отправить через IP: ${ip}`);

try {
// Делаем POST-запрос к Telegram API
const res = await axios.post(url, {
chat_id: CHAT_ID,      // Куда отправлять
text: text,            // Текст сообщения
parse_mode: 'HTML'     // Разрешаем HTML-теги в тексте (жирный, курсив)
}, {
httpsAgent: httpsAgent,                    // Используем наш агент
headers: { 'Host': 'api.telegram.org' },   // Подменяем заголовок Host (важно для IP!)
timeout: 15000                             // Таймаут 15 секунд на попытку
});

// Если ответ успешный — возвращаем true
if (res.data.ok) {
console.log('✅ Успешно отправлено через', ip);
return true;
}
} catch (err) {
// Если ошибка — логируем и пробуем следующий IP
console.warn(`⚠️ Не удалось через ${ip}:`, err.code || err.message);
lastError = err;
}
}

// Если цикл закончился и ни один IP не сработал — выбрасываем ошибку
throw lastError;
}

// ============================================================================
// 📩 API: ОБРАТНАЯ СВЯЗЬ (форма с главной страницы)
// ============================================================================

app.post('/send-message', async (req, res) => {
// Достаём данные из тела запроса
const { name, phone, message } = req.body;

// Проверка: все ли поля заполнены
if (!name || !phone || !message) {
return res.status(400).json({ ok: false });
}

// Формируем красивое сообщение для Telegram
const text = `📩 <b>Сообщение с сайта</b>\n👤 ${name}\n📱 ${phone}\n💬 ${message}`;

try {
// Пытаемся отправить в Telegram
await sendToTelegram(text);
res.json({ ok: true }); // Сообщаем клиенту об успехе
} catch (e) {
console.error('❌ Ошибка /send-message:', e.message);
// Возвращаем ошибку клиенту (но без деталей, чтобы не светить внутренности)
res.status(500).json({ ok: false, description: 'Ошибка соединения с Telegram' });
}
});

// ============================================================================
// 🛒 API: ОФОРМЛЕНИЕ ЗАКАЗА (форма из меню)
// ============================================================================

app.post('/send-order', async (req, res) => {
console.log('📦 Заказ получен:', req.body); // Логируем заказ в консоль

const { name, phone, street, cartItems, total } = req.body;

// Проверка: все ли обязательные поля заполнены
if (!name || !phone || !street || !cartItems || cartItems.length === 0) {
return res.status(400).json({ ok: false, description: 'Заполните все поля' });
}

// Формируем список товаров в читаемом виде
// Пример: "1. Латте х2 — 400₽"
const itemsList = cartItems.map((i, idx) =>
`${idx+1}. ${i.name} x${i.quantity} — ${i.price*i.quantity}₽`
).join('\n');

// Формируем итоговое сообщение для бота
const text = `🛒 <b>НОВЫЙ ЗАКАЗ</b>\n━━━━━━━━━━\n👤 ${name}\n📱 ${phone}\n📍 ${street}\n━━━━━━━━━━\n📋 ${itemsList}\n💰 <b>Итого: ${total} ₽</b>`;

try {
await sendToTelegram(text); // Отправляем в Telegram
res.json({ ok: true, total }); // Возвращаем успех и сумму заказа
} catch (e) {
console.error('💥 Ошибка /send-order:', e.message);
res.status(500).json({ ok: false, description: 'Не удалось отправить заказ' });
}
});

// ============================================================================
// 🌐 МАРШРУТЫ: ОТДАЧА СТРАНИЦ (роутинг)
// ============================================================================

// Главная страница (корень сайта)
app.get('/', (req, res) => res.sendFile(path.join(__dirname, 'Главная.html')));

// Страница меню
app.get('/menu', (req, res) => res.sendFile(path.join(__dirname, 'Меню.html')));

// Страница "Мы на карте" (оригинальное имя файла)
app.get('/map', (req, res) => res.sendFile(path.join(__dirname, 'Untitled-1.html')));

// Страница "Работа у нас"
app.get('/work', (req, res) => res.sendFile(path.join(__dirname, 'Work.html')));

// Страница отзывов (отдельный маршрут, чтобы не конфликтовать с API /reviews)
app.get('/reviews-page', (req, res) => res.sendFile(path.join(__dirname, 'Отзывы.html')));

// ============================================================================
// 🚀 ЗАПУСК СЕРВЕРА
// ============================================================================

app.listen(PORT, '0.0.0.0', () => {
  console.log(`✅ Сервер запущен: http://localhost:${PORT}`);
  console.log(`📁 Раздаёт файлы из: ${__dirname}`);
  console.log(`💡 Если не открывается — проверьте, что порт ${PORT} не занят`);
});

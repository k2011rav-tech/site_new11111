'use strict';

const express = require('express');
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');

const app = express();
const PORT = process.env.PORT || 3000;
const FOUNDER_PASSWORD = process.env.FOUNDER_PASSWORD || 'founder123';
const ADMIN_PASSWORD = process.env.ADMIN_PASSWORD || 'admin123';
const DEFAULT_DOWNLOAD = 'https://example.com/mygame-setup.zip';
const USE_DB = Boolean(process.env.DATABASE_URL);

app.use(express.json({ limit: '1mb' }));
app.use(express.static(path.join(__dirname, 'public')));

let pool = null;
if (USE_DB) {
  const { Pool } = require('pg');
  pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: /localhost|127\.0\.0\.1/.test(process.env.DATABASE_URL) ? false : { rejectUnauthorized: false }
  });
}

// ---------- пароли и токены ----------
function hashPassword(password, salt) {
  salt = salt || crypto.randomBytes(16).toString('hex');
  return salt + ':' + crypto.scryptSync(String(password), salt, 64).toString('hex');
}
function checkPassword(password, stored) {
  try {
    const parts = String(stored).split(':');
    if (parts.length !== 2) return false;
    return crypto.timingSafeEqual(Buffer.from(parts[1], 'hex'), crypto.scryptSync(String(password), parts[0], 64));
  } catch (e) { return false; }
}
function newToken() { return crypto.randomBytes(24).toString('hex'); }
function nowISO() { return new Date().toISOString(); }

// ---------- JSON-хранилище (используется, если нет DATABASE_URL) ----------
const DATA_FILE = path.join(__dirname, 'data.json');
let json = null;
function loadJson() {
  if (json) return json;
  try { json = JSON.parse(fs.readFileSync(DATA_FILE, 'utf8')); } catch (e) { json = null; }
  if (!json || typeof json !== 'object') json = {};
  if (!Array.isArray(json.users)) json.users = [];
  if (!Array.isArray(json.news)) json.news = [];
  if (!Array.isArray(json.screenshots)) json.screenshots = [];
  if (!Array.isArray(json.messages)) json.messages = [];
  if (!json.sessions || typeof json.sessions !== 'object') json.sessions = {};
  if (!json.settings || typeof json.settings !== 'object') json.settings = {};
  if (!json.seq) json.seq = 1;
  return json;
}
function saveJson() {
  try { fs.writeFileSync(DATA_FILE, JSON.stringify(json, null, 2)); }
  catch (e) { console.error('Не удалось сохранить data.json:', e.message); }
}
function nextId() { const d = loadJson(); return d.seq++; }

// ---------- единый слой хранилища ----------
const db = {
  async findUserByLogin(login) {
    if (USE_DB) {
      const r = await pool.query('SELECT * FROM users WHERE lower(login)=lower($1)', [login]);
      return r.rows[0] || null;
    }
    const d = loadJson();
    return d.users.find(u => u.login.toLowerCase() === String(login).toLowerCase()) || null;
  },
  async findUserById(id) {
    if (USE_DB) {
      const r = await pool.query('SELECT * FROM users WHERE id=$1', [id]);
      return r.rows[0] || null;
    }
    const d = loadJson();
    return d.users.find(u => u.id === Number(id)) || null;
  },
  async findUserByToken(tok) {
    if (!tok) return null;
    if (USE_DB) {
      const r = await pool.query('SELECT u.* FROM tokens t JOIN users u ON u.id=t.user_id WHERE t.token=$1', [tok]);
      return r.rows[0] || null;
    }
    const d = loadJson();
    const uid = d.sessions[tok];
    return uid ? d.users.find(u => u.id === uid) || null : null;
  },
  async createSession(userId) {
    const tok = newToken();
    if (USE_DB) {
      await pool.query('INSERT INTO tokens(token, user_id) VALUES($1,$2)', [tok, userId]);
    } else {
      const d = loadJson();
      d.sessions[tok] = userId;
      saveJson();
    }
    return tok;
  },
  async dropSession(tok) {
    if (!tok) return;
    if (USE_DB) {
      await pool.query('DELETE FROM tokens WHERE token=$1', [tok]);
    } else {
      const d = loadJson();
      delete d.sessions[tok];
      saveJson();
    }
  },
  async createUser(login, password, role) {
    const pass = hashPassword(password);
    if (USE_DB) {
      const r = await pool.query('INSERT INTO users(login, pass, role) VALUES($1,$2,$3) RETURNING *', [login, pass, role]);
      return r.rows[0];
    }
    const d = loadJson();
    const u = { id: nextId(), login, pass, role, created: nowISO() };
    d.users.push(u);
    saveJson();
    return u;
  },
  async setUserRole(id, role) {
    if (USE_DB) {
      await pool.query('UPDATE users SET role=$1 WHERE id=$2', [role, id]);
    } else {
      const d = loadJson();
      const u = d.users.find(u => u.id === Number(id));
      if (u) u.role = role;
      saveJson();
    }
  },
  async listUsers() {
    if (USE_DB) {
      const r = await pool.query('SELECT id, login, role, created FROM users ORDER BY id');
      return r.rows;
    }
    return loadJson().users.map(u => ({ id: u.id, login: u.login, role: u.role, created: u.created }));
  },
  async listNews() {
    if (USE_DB) {
      const r = await pool.query('SELECT * FROM news ORDER BY created DESC, id DESC');
      return r.rows;
    }
    return [...loadJson().news].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  },
  async addNews(title, text) {
    if (USE_DB) {
      const r = await pool.query('INSERT INTO news(title, text) VALUES($1,$2) RETURNING *', [title, text]);
      return r.rows[0];
    }
    const d = loadJson();
    const n = { id: nextId(), title, text, date: nowISO() };
    d.news.push(n);
    saveJson();
    return n;
  },
  async delNews(id) {
    if (USE_DB) {
      await pool.query('DELETE FROM news WHERE id=$1', [id]);
      return;
    }
    const d = loadJson();
    const i = d.news.findIndex(n => n.id === Number(id));
    if (i !== -1) { d.news.splice(i, 1); saveJson(); }
  },
  async listShots() {
    if (USE_DB) {
      const r = await pool.query('SELECT * FROM screenshots ORDER BY created DESC, id DESC');
      return r.rows;
    }
    return [...loadJson().screenshots].sort((a, b) => String(b.date || '').localeCompare(String(a.date || '')));
  },
  async addShot(url, caption) {
    if (USE_DB) {
      const r = await pool.query('INSERT INTO screenshots(url, caption) VALUES($1,$2) RETURNING *', [url, caption]);
      return r.rows[0];
    }
    const d = loadJson();
    const s = { id: nextId(), url, caption, date: nowISO() };
    d.screenshots.push(s);
    saveJson();
    return s;
  },
  async delShot(id) {
    if (USE_DB) {
      await pool.query('DELETE FROM screenshots WHERE id=$1', [id]);
      return;
    }
    const d = loadJson();
    const i = d.screenshots.findIndex(s => s.id === Number(id));
    if (i !== -1) { d.screenshots.splice(i, 1); saveJson(); }
  },
  async listMessages(chat) {
    if (USE_DB) {
      const r = await pool.query('SELECT id, login, role, text, created FROM messages WHERE chat=$1 ORDER BY created ASC, id ASC', [chat]);
      return r.rows;
    }
    return loadJson().messages
      .filter(m => m.chat === chat)
      .sort((a, b) => String(a.date || '').localeCompare(String(b.date || '')))
      .map(m => ({ id: m.id, login: m.login, role: m.role, text: m.text, date: m.date }));
  },
  async addMessage(chat, user, text) {
    if (USE_DB) {
      const r = await pool.query(
        'INSERT INTO messages(chat, user_id, login, role, text) VALUES($1,$2,$3,$4,$5) RETURNING *',
        [chat, user.id, user.login, user.role, text]);
      return r.rows[0];
    }
    const d = loadJson();
    const m = { id: nextId(), chat, login: user.login, role: user.role, text, date: nowISO() };
    d.messages.push(m);
    saveJson();
    return m;
  },
  async findMessage(id) {
    if (USE_DB) {
      const r = await pool.query('SELECT * FROM messages WHERE id=$1', [id]);
      return r.rows[0] || null;
    }
    const d = loadJson();
    return d.messages.find(m => m.id === Number(id)) || null;
  },
  async delMessage(id) {
    if (USE_DB) {
      await pool.query('DELETE FROM messages WHERE id=$1', [id]);
      return;
    }
    const d = loadJson();
    const i = d.messages.findIndex(m => m.id === Number(id));
    if (i !== -1) { d.messages.splice(i, 1); saveJson(); }
  },
  async getSetting(key) {
    if (USE_DB) {
      const r = await pool.query('SELECT value FROM settings WHERE key=$1', [key]);
      return r.rows[0] ? r.rows[0].value : null;
    }
    const d = loadJson();
    return d.settings[key] || null;
  },
  async setSetting(key, value) {
    if (USE_DB) {
      await pool.query('INSERT INTO settings(key, value) VALUES($1,$2) ON CONFLICT (key) DO UPDATE SET value=EXCLUDED.value', [key, value]);
    } else {
      const d = loadJson();
      d.settings[key] = value;
      saveJson();
    }
  }
};

async function initStorage() {
  if (USE_DB) {
    await pool.query('CREATE TABLE IF NOT EXISTS users (id serial PRIMARY KEY, login text UNIQUE NOT NULL, pass text NOT NULL, role text NOT NULL DEFAULT "member", created timestamptz NOT NULL DEFAULT now())');
    await pool.query('CREATE TABLE IF NOT EXISTS tokens (token text PRIMARY KEY, user_id integer NOT NULL REFERENCES users(id) ON DELETE CASCADE, created timestamptz NOT NULL DEFAULT now())');
    await pool.query('CREATE TABLE IF NOT EXISTS news (id serial PRIMARY KEY, title text NOT NULL, text text NOT NULL, created timestamptz NOT NULL DEFAULT now())');
    await pool.query('CREATE TABLE IF NOT EXISTS screenshots (id serial PRIMARY KEY, url text NOT NULL, caption text, created timestamptz NOT NULL DEFAULT now())');
    await pool.query('CREATE TABLE IF NOT EXISTS messages (id serial PRIMARY KEY, chat text NOT NULL, user_id integer, login text NOT NULL, role text NOT NULL, text text NOT NULL, created timestamptz NOT NULL DEFAULT now())');
    await pool.query('CREATE TABLE IF NOT EXISTS settings (key text PRIMARY KEY, value text NOT NULL)');
  }
  if (!(await db.findUserByLogin('founder'))) await db.createUser('founder', FOUNDER_PASSWORD, 'founder');
  if (!(await db.findUserByLogin('admin'))) await db.createUser('admin', ADMIN_PASSWORD, 'admin');
  if (!(await db.getSetting('download_url'))) await db.setSetting('download_url', DEFAULT_DOWNLOAD);
  if ((await db.listNews()).length === 0) {
    await db.addNews('Запуск портала MYGAME', 'Портал официально открыт! Скачивайте игру, регистрируйтесь и заходите в общий чат.');
    await db.addNews('Обновление 1.0', 'Первое обновление портала: ускорена загрузка, добавлены новые экраны и исправлены мелкие ошибки.');
    await db.addNews('Конкурс скриншотов', 'Присылайте самые красивые скриншоты в чат — лучшие попадут в галерею портала.');
  }
  if ((await db.listShots()).length === 0) {
    await db.addShot('https://picsum.photos/seed/mg-neon-city/1200/700', 'Неоновый город');
    await db.addShot('https://picsum.photos/seed/mg-space/1200/700', 'Орбитальная станция');
    await db.addShot('https://picsum.photos/seed/mg-racer/1200/700', 'Ночные гонки');
    await db.addShot('https://picsum.photos/seed/mg-arena/1200/700', 'Арена 2060');
  }
}

// ---------- middleware ----------
function safeUser(u) { return u ? { id: u.id, login: u.login, role: u.role, created: u.created } : null; }
function isAdminUser(u) { return Boolean(u && (u.role === 'admin' || u.role === 'founder')); }
const requireAuth = (req, res, next) => { if (!req.user) return res.status(401).json({ error: 'Требуется вход' }); next(); };
const requireAdmin = (req, res, next) => { if (!isAdminUser(req.user)) return res.status(403).json({ error: 'Доступ только для админов' }); next(); };
const requireFounder = (req, res, next) => { if (!req.user || req.user.role !== 'founder') return res.status(403).json({ error: 'Доступ только для основателя' }); next(); };

app.use('/api', (req, res, next) => {
  const tok = req.get('x-token') || '';
  db.findUserByToken(tok).then(u => { req.user = u; req.token = tok; next(); }).catch(next);
});

// ---------- аккаунты ----------
app.post('/api/register', async (req, res) => {
  try {
    const login = String((req.body && req.body.login) || '').trim();
    const password = String((req.body && req.body.password) || '');
    if (!/^[A-Za-z0-9_]{3,20}$/.test(login)) return res.status(400).json({ error: 'Логин: 3-20 символов, латиница, цифры и _' });
    if (password.length < 4) return res.status(400).json({ error: 'Пароль: минимум 4 символа' });
    if (await db.findUserByLogin(login)) return res.status(400).json({ error: 'Такой логин уже занят' });
    const u = await db.createUser(login, password, 'member');
    const tok = await db.createSession(u.id);
    res.json({ token: tok, user: safeUser(u) });
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.post('/api/login', async (req, res) => {
  try {
    const login = String((req.body && req.body.login) || '').trim();
    const password = String((req.body && req.body.password) || '');
    const u = await db.findUserByLogin(login);
    if (!u || !checkPassword(password, u.pass)) return res.status(401).json({ error: 'Неверный логин или пароль' });
    const tok = await db.createSession(u.id);
    res.json({ token: tok, user: safeUser(u) });
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.post('/api/logout', async (req, res) => {
  try { await db.dropSession(req.token); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.get('/api/me', (req, res) => {
  res.json({ user: safeUser(req.user) });
});

// ---------- настройки (ссылка на игру) ----------
app.get('/api/settings', async (req, res) => {
  try {
    const url = await db.getSetting('download_url');
    res.json({ download_url: url || DEFAULT_DOWNLOAD, version: '1.0' });
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.post('/api/settings', requireFounder, async (req, res) => {
  try {
    const url = String((req.body && req.body.download_url) || '').trim();
    if (!/^https?:\/\/.+/i.test(url)) return res.status(400).json({ error: 'Ссылка должна начинаться с http:// или https://' });
    await db.setSetting('download_url', url);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

// ---------- новости ----------
app.get('/api/news', async (req, res) => {
  try {
    const list = await db.listNews();
    res.json(list.map(n => ({ id: n.id, title: n.title, text: n.text, date: n.created || n.date })));
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.post('/api/news', requireAdmin, async (req, res) => {
  try {
    const title = String((req.body && req.body.title) || '').trim();
    const text = String((req.body && req.body.text) || '').trim();
    if (!title || title.length > 120) return res.status(400).json({ error: 'Заголовок: 1-120 символов' });
    if (!text || text.length > 5000) return res.status(400).json({ error: 'Текст: 1-5000 символов' });
    res.json(await db.addNews(title, text));
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.delete('/api/news/:id', requireAdmin, async (req, res) => {
  try { await db.delNews(req.params.id); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

// ---------- скриншоты ----------
app.get('/api/screenshots', requireAuth, async (req, res) => {
  try {
    const list = await db.listShots();
    res.json(list.map(s => ({ id: s.id, url: s.url, caption: s.caption, date: s.created || s.date })));
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.post('/api/screenshots', requireAdmin, async (req, res) => {
  try {
    const url = String((req.body && req.body.url) || '').trim();
    const caption = String((req.body && req.body.caption) || '').trim().slice(0, 120);
    if (!/^https?:\/\/.+/i.test(url)) return res.status(400).json({ error: 'Ссылка на картинку должна начинаться с http:// или https://' });
    res.json(await db.addShot(url, caption));
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.delete('/api/screenshots/:id', requireAdmin, async (req, res) => {
  try { await db.delShot(req.params.id); res.json({ ok: true }); }
  catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

// ---------- чаты ----------
app.get('/api/chat', async (req, res) => {
  try {
    const kind = req.query.chat === 'admin' ? 'admin' : 'common';
    if (kind === 'admin' && !isAdminUser(req.user)) return res.status(403).json({ error: 'Доступ только для админов' });
    if (!req.user) return res.status(401).json({ error: 'Требуется вход' });
    const list = await db.listMessages(kind);
    res.json(list.map(m => ({ id: m.id, login: m.login, role: m.role, text: m.text, date: m.created || m.date })));
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.post('/api/chat', requireAuth, async (req, res) => {
  try {
    const kind = req.query.chat === 'admin' ? 'admin' : 'common';
    if (kind === 'admin' && !isAdminUser(req.user)) return res.status(403).json({ error: 'Доступ только для админов' });
    const text = String((req.body && req.body.text) || '').trim();
    if (!text) return res.status(400).json({ error: 'Введите сообщение' });
    if (text.length > 500) return res.status(400).json({ error: 'Максимум 500 символов' });
    await db.addMessage(kind, req.user, text);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.delete('/api/chat/:id', requireAuth, async (req, res) => {
  try {
    const kind = req.query.chat === 'admin' ? 'admin' : 'common';
    if (kind === 'admin' && !isAdminUser(req.user)) return res.status(403).json({ error: 'Доступ только для админов' });
    const m = await db.findMessage(req.params.id);
    if (!m || (m.chat || 'common') !== kind) return res.status(404).json({ error: 'Сообщение не найдено' });
    if (m.login !== req.user.login && !isAdminUser(req.user)) return res.status(403).json({ error: 'Можно удалять только свои сообщения' });
    await db.delMessage(m.id);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

// ---------- пользователи (только основатель) ----------
app.get('/api/users', requireFounder, async (req, res) => {
  try { res.json(await db.listUsers()); }
  catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

app.post('/api/users/:id/role', requireFounder, async (req, res) => {
  try {
    const target = await db.findUserById(req.params.id);
    if (!target) return res.status(404).json({ error: 'Пользователь не найден' });
    if (target.role === 'founder') return res.status(400).json({ error: 'Роль основателя изменить нельзя' });
    const role = req.body && req.body.role;
    if (role !== 'admin' && role !== 'member') return res.status(400).json({ error: 'Неверная роль' });
    await db.setUserRole(target.id, role);
    res.json({ ok: true });
  } catch (e) { res.status(500).json({ error: 'Ошибка сервера' }); }
});

// ---------- fallback ----------
app.use((req, res) => {
  if (req.method === 'GET' && !req.path.startsWith('/api/')) {
    return res.sendFile(path.join(__dirname, 'public', 'index.html'));
  }
  res.status(404).json({ error: 'Не найдено' });
});

initStorage().then(() => {
  app.listen(PORT, () => console.log('MYGAME portal запущен: http://localhost:' + PORT));
}).catch(err => {
  console.error('Ошибка инициализации хранилища:', err.message);
  process.exit(1);
});

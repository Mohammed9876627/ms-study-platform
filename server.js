const express = require('express');
const { Pool, types } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');

types.setTypeParser(20, (v) => parseInt(v, 10)); // BIGINT -> JS number

const SECRET = process.env.JWT_SECRET || 'change-me-in-production';
const PORT = process.env.PORT || 3000;
const DB_URL = process.env.DATABASE_URL;
if (!DB_URL) {
  console.error('DATABASE_URL is missing. Add your PostgreSQL connection string as an environment variable.');
  process.exit(1);
}
const local = /localhost|127\.0\.0\.1/.test(DB_URL);
const pool = new Pool({ connectionString: DB_URL, ssl: local ? false : { rejectUnauthorized: false } });
const db = (text, params) => pool.query(text, params);

async function init() {
  await db(`
    CREATE TABLE IF NOT EXISTS users(id SERIAL PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, hash TEXT NOT NULL);
    CREATE TABLE IF NOT EXISTS exams(id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, date BIGINT NOT NULL, difficulty INTEGER DEFAULT 2);
    CREATE TABLE IF NOT EXISTS tasks(id SERIAL PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL, done INTEGER DEFAULT 0);
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS subject TEXT;
    ALTER TABLE tasks ADD COLUMN IF NOT EXISTS due BIGINT;
    CREATE TABLE IF NOT EXISTS study_groups(id SERIAL PRIMARY KEY, name TEXT NOT NULL, code TEXT UNIQUE NOT NULL);
    CREATE TABLE IF NOT EXISTS members(group_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(group_id, user_id));
  `);
}

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const h = (fn) => (req, res, next) => fn(req, res).catch(next); // forward async errors
const token = (uid) => jwt.sign({ uid }, SECRET, { expiresIn: '14d' });
const auth = (req, res, next) => {
  try {
    req.uid = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET).uid;
    next();
  } catch {
    res.status(401).json({ error: 'سجّل الدخول أولًا' });
  }
};

app.get('/api/health', (req, res) => res.json({ ok: true }));

// ---- Auth ----
app.post('/api/register', h(async (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 6)
    return res.status(400).json({ error: 'تأكد من الاسم والبريد وكلمة مرور من 6 أحرف على الأقل' });
  try {
    const r = await db('INSERT INTO users(name,email,hash) VALUES($1,$2,$3) RETURNING id',
      [name.trim(), email.toLowerCase(), bcrypt.hashSync(password, 10)]);
    res.json({ token: token(r.rows[0].id), name: name.trim() });
  } catch (e) {
    if (e.code === '23505') return res.status(409).json({ error: 'هذا البريد مسجّل من قبل' });
    throw e;
  }
}));

app.post('/api/login', h(async (req, res) => {
  const { email, password } = req.body || {};
  const r = await db('SELECT * FROM users WHERE email=$1', [(email || '').toLowerCase()]);
  const u = r.rows[0];
  if (!u || !bcrypt.compareSync(password || '', u.hash))
    return res.status(401).json({ error: 'البريد أو كلمة المرور غير صحيحة' });
  res.json({ token: token(u.id), name: u.name });
}));

// ---- Exams & tasks (same CRUD shape) ----
function resource(route, table, cols, opt = []) {
  const all = [...cols, ...opt];
  const vals = (b) => all.map((c) => (b[c] === '' || b[c] === undefined ? null : b[c]));
  const bad = (b) => cols.some((c) => b[c] === undefined || b[c] === null || b[c] === '');
  app.get(`/api/${route}`, auth, h(async (req, res) => {
    const r = await db(`SELECT * FROM ${table} WHERE user_id=$1 ORDER BY id`, [req.uid]);
    res.json(r.rows);
  }));
  app.post(`/api/${route}`, auth, h(async (req, res) => {
    if (bad(req.body)) return res.status(400).json({ error: 'بيانات ناقصة' });
    const ph = all.map((_, i) => `$${i + 2}`).join(',');
    const r = await db(`INSERT INTO ${table}(user_id,${all.join(',')}) VALUES($1,${ph}) RETURNING id`, [req.uid, ...vals(req.body)]);
    res.json({ id: r.rows[0].id });
  }));
  app.put(`/api/${route}/:id`, auth, h(async (req, res) => {
    if (bad(req.body)) return res.status(400).json({ error: 'بيانات ناقصة' });
    const set = all.map((c, i) => `${c}=$${i + 1}`).join(',');
    await db(`UPDATE ${table} SET ${set} WHERE id=$${all.length + 1} AND user_id=$${all.length + 2}`, [...vals(req.body), req.params.id, req.uid]);
    res.json({ ok: true });
  }));
  app.delete(`/api/${route}/:id`, auth, h(async (req, res) => {
    await db(`DELETE FROM ${table} WHERE id=$1 AND user_id=$2`, [req.params.id, req.uid]);
    res.json({ ok: true });
  }));
}
resource('exams', 'exams', ['name', 'date', 'difficulty']);
resource('tasks', 'tasks', ['title'], ['subject', 'due']);
app.patch('/api/tasks/:id/toggle', auth, h(async (req, res) => {
  await db('UPDATE tasks SET done=1-done WHERE id=$1 AND user_id=$2', [req.params.id, req.uid]);
  res.json({ ok: true });
}));

// ---- Study groups ----
app.get('/api/groups', auth, h(async (req, res) => {
  const r = await db(
    'SELECT g.id,g.name,g.code FROM study_groups g JOIN members m ON m.group_id=g.id WHERE m.user_id=$1 ORDER BY g.id',
    [req.uid]);
  res.json(r.rows);
}));

app.post('/api/groups', auth, h(async (req, res) => {
  if (!req.body.name) return res.status(400).json({ error: 'اكتب اسم المجموعة' });
  const code = Math.random().toString(36).slice(2, 8).toUpperCase();
  const r = await db('INSERT INTO study_groups(name,code) VALUES($1,$2) RETURNING id', [req.body.name, code]);
  await db('INSERT INTO members VALUES($1,$2)', [r.rows[0].id, req.uid]);
  res.json({ id: r.rows[0].id, code });
}));

app.post('/api/groups/join', auth, h(async (req, res) => {
  const g = await db('SELECT id FROM study_groups WHERE code=$1', [(req.body.code || '').toUpperCase()]);
  if (!g.rows[0]) return res.status(404).json({ error: 'رمز الدعوة غير صحيح' });
  await db('INSERT INTO members VALUES($1,$2) ON CONFLICT DO NOTHING', [g.rows[0].id, req.uid]);
  res.json({ id: g.rows[0].id });
}));

app.get('/api/groups/:id/progress', auth, h(async (req, res) => {
  const ok = await db('SELECT 1 FROM members WHERE group_id=$1 AND user_id=$2', [req.params.id, req.uid]);
  if (!ok.rows[0]) return res.status(403).json({ error: 'لست عضوًا في هذه المجموعة' });
  const m = await db('SELECT u.id, u.name FROM members m JOIN users u ON u.id=m.user_id WHERE m.group_id=$1', [req.params.id]);
  const t = await db('SELECT user_id,title,done,subject,due FROM tasks WHERE user_id = ANY($1::int[]) ORDER BY id', [m.rows.map((x) => x.id)]);
  res.json(m.rows.map((u) => {
    const L = t.rows.filter((x) => x.user_id === u.id);
    const done = L.filter((x) => x.done).length;
    return {
      name: u.name, me: u.id === req.uid, total: L.length, done,
      percent: L.length ? Math.round((done / L.length) * 100) : 0,
      tasks: L.map(({ title, done: d, subject, due }) => ({ title, done: d, subject, due })),
    };
  }).sort((a, b) => b.percent - a.percent || b.done - a.done));
}));

app.use((err, req, res, next) => {
  console.error(err);
  res.status(500).json({ error: 'خطأ في الخادم' });
});

init()
  .then(() => app.listen(PORT, () => console.log(`MS platform running on port ${PORT}`)))
  .catch((e) => { console.error('Database init failed:', e.message); process.exit(1); });

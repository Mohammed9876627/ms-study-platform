const express = require('express');
const Database = require('better-sqlite3');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const path = require('path');

const SECRET = process.env.JWT_SECRET || 'change-me-in-production';
const PORT = process.env.PORT || 3000;
const db = new Database(process.env.DB_FILE || 'ms.db');

db.exec(`
CREATE TABLE IF NOT EXISTS users(id INTEGER PRIMARY KEY, name TEXT NOT NULL, email TEXT UNIQUE NOT NULL, hash TEXT NOT NULL);
CREATE TABLE IF NOT EXISTS exams(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, name TEXT NOT NULL, date INTEGER NOT NULL, difficulty INTEGER DEFAULT 2);
CREATE TABLE IF NOT EXISTS tasks(id INTEGER PRIMARY KEY, user_id INTEGER NOT NULL, title TEXT NOT NULL, done INTEGER DEFAULT 0);
CREATE TABLE IF NOT EXISTS study_groups(id INTEGER PRIMARY KEY, name TEXT NOT NULL, code TEXT UNIQUE NOT NULL);
CREATE TABLE IF NOT EXISTS members(group_id INTEGER NOT NULL, user_id INTEGER NOT NULL, PRIMARY KEY(group_id, user_id));
`);

const app = express();
app.use(express.json({ limit: '100kb' }));
app.use(express.static(path.join(__dirname, 'public')));

const token = (uid) => jwt.sign({ uid }, SECRET, { expiresIn: '14d' });
const auth = (req, res, next) => {
  try {
    req.uid = jwt.verify((req.headers.authorization || '').replace('Bearer ', ''), SECRET).uid;
    next();
  } catch {
    res.status(401).json({ error: 'سجّل الدخول أولًا' });
  }
};

app.get('/api/health', (q, s) => s.json({ ok: true }));

// ---- Auth ----
app.post('/api/register', (req, res) => {
  const { name, email, password } = req.body || {};
  if (!name || !/^\S+@\S+\.\S+$/.test(email || '') || (password || '').length < 6)
    return res.status(400).json({ error: 'تأكد من الاسم والبريد وكلمة مرور من 6 أحرف على الأقل' });
  try {
    const r = db.prepare('INSERT INTO users(name,email,hash) VALUES(?,?,?)')
      .run(name.trim(), email.toLowerCase(), bcrypt.hashSync(password, 10));
    res.json({ token: token(r.lastInsertRowid), name: name.trim() });
  } catch {
    res.status(409).json({ error: 'هذا البريد مسجّل من قبل' });
  }
});

app.post('/api/login', (req, res) => {
  const { email, password } = req.body || {};
  const u = db.prepare('SELECT * FROM users WHERE email=?').get((email || '').toLowerCase());
  if (!u || !bcrypt.compareSync(password || '', u.hash))
    return res.status(401).json({ error: 'البريد أو كلمة المرور غير صحيحة' });
  res.json({ token: token(u.id), name: u.name });
});

// ---- Exams & tasks (same CRUD shape) ----
function resource(route, table, cols) {
  app.get(`/api/${route}`, auth, (q, s) =>
    s.json(db.prepare(`SELECT * FROM ${table} WHERE user_id=?`).all(q.uid)));
  app.post(`/api/${route}`, auth, (q, s) => {
    const v = cols.map((c) => q.body[c]);
    if (v.some((x) => x === undefined || x === ''))
      return s.status(400).json({ error: 'بيانات ناقصة' });
    const r = db.prepare(`INSERT INTO ${table}(user_id,${cols}) VALUES(?,${cols.map(() => '?')})`).run(q.uid, ...v);
    s.json({ id: r.lastInsertRowid });
  });
  app.delete(`/api/${route}/:id`, auth, (q, s) => {
    db.prepare(`DELETE FROM ${table} WHERE id=? AND user_id=?`).run(q.params.id, q.uid);
    s.json({ ok: true });
  });
}
resource('exams', 'exams', ['name', 'date', 'difficulty']);
resource('tasks', 'tasks', ['title']);
app.patch('/api/tasks/:id/toggle', auth, (q, s) => {
  db.prepare('UPDATE tasks SET done=1-done WHERE id=? AND user_id=?').run(q.params.id, q.uid);
  s.json({ ok: true });
});

// ---- Study groups ----
app.get('/api/groups', auth, (q, s) =>
  s.json(db.prepare('SELECT g.id,g.name,g.code FROM study_groups g JOIN members m ON m.group_id=g.id WHERE m.user_id=?').all(q.uid)));

app.post('/api/groups', auth, (q, s) => {
  if (!q.body.name) return s.status(400).json({ error: 'اكتب اسم المجموعة' });
  const code = Math.random().toString(36).slice(2, 8).toUpperCase();
  const r = db.prepare('INSERT INTO study_groups(name,code) VALUES(?,?)').run(q.body.name, code);
  db.prepare('INSERT INTO members VALUES(?,?)').run(r.lastInsertRowid, q.uid);
  s.json({ id: r.lastInsertRowid, code });
});

app.post('/api/groups/join', auth, (q, s) => {
  const g = db.prepare('SELECT id FROM study_groups WHERE code=?').get((q.body.code || '').toUpperCase());
  if (!g) return s.status(404).json({ error: 'رمز الدعوة غير صحيح' });
  db.prepare('INSERT OR IGNORE INTO members VALUES(?,?)').run(g.id, q.uid);
  s.json({ id: g.id });
});

app.get('/api/groups/:id/progress', auth, (q, s) => {
  const ok = db.prepare('SELECT 1 FROM members WHERE group_id=? AND user_id=?').get(q.params.id, q.uid);
  if (!ok) return s.status(403).json({ error: 'لست عضوًا في هذه المجموعة' });
  const rows = db.prepare(`
    SELECT u.name, COUNT(t.id) AS total, COALESCE(SUM(t.done),0) AS done
    FROM members m JOIN users u ON u.id=m.user_id LEFT JOIN tasks t ON t.user_id=u.id
    WHERE m.group_id=? GROUP BY u.id`).all(q.params.id);
  s.json(rows.map((r) => ({ name: r.name, percent: r.total ? Math.round((r.done / r.total) * 100) : 0 })));
});

app.use((err, q, s, n) => s.status(500).json({ error: 'خطأ في الخادم' }));

app.listen(PORT, () => console.log(`MS platform running on http://localhost:${PORT}`));

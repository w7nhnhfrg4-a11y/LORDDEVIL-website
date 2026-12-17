require("dotenv").config();
const express = require("express");
const http = require("http");
const path = require("path");
const session = require("express-session");
const SQLiteStoreFactory = require("connect-sqlite3");
const Database = require("better-sqlite3");
const bcrypt = require("bcryptjs");
const rateLimit = require("express-rate-limit");
const { Server } = require("socket.io");

const app = express();
const server = http.createServer(app);
const io = new Server(server);
const PORT = process.env.PORT || 3000;
const SESSION_SECRET = process.env.SESSION_SECRET;
if (!SESSION_SECRET || SESSION_SECRET.length < 32) {
  console.error("Set SESSION_SECRET in .env to a random string of at least 32 characters.");
  process.exit(1);
}

const dataDir = path.join(__dirname, "data");
require("fs").mkdirSync(dataDir, { recursive: true });
const db = new Database(path.join(dataDir, "lorddevil.sqlite"));
db.pragma("journal_mode = WAL");
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    username TEXT NOT NULL,
    email TEXT NOT NULL UNIQUE,
    password_hash TEXT NOT NULL,
    role TEXT NOT NULL DEFAULT 'user',
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
  );
  CREATE TABLE IF NOT EXISTS messages (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    user_id INTEGER NOT NULL,
    username TEXT NOT NULL,
    body TEXT NOT NULL,
    created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
    FOREIGN KEY(user_id) REFERENCES users(id)
  );
`);

const SQLiteStore = SQLiteStoreFactory(session);
const sessionMiddleware = session({
  store: new SQLiteStore({ db: "sessions.sqlite", dir: dataDir }),
  secret: SESSION_SECRET,
  resave: false,
  saveUninitialized: false,
  cookie: {
    httpOnly: true,
    sameSite: "strict",
    secure: process.env.NODE_ENV === "production",
    maxAge: 7 * 24 * 60 * 60 * 1000
  }
});
app.use(express.json({ limit: "20kb" }));
app.use(sessionMiddleware);
app.use(express.static(path.join(__dirname, "public")));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, limit: 15, standardHeaders: true, legacyHeaders: false });
const chatLimiter = rateLimit({ windowMs: 60 * 1000, limit: 20, standardHeaders: true, legacyHeaders: false });

function safeUser(row) {
  return row ? { id: row.id, username: row.username, email: row.email, role: row.role } : null;
}
function requireAuth(req, res, next) {
  if (!req.session.user) return res.status(401).json({ error: "Please sign in first." });
  next();
}
function requireAdmin(req, res, next) {
  if (!req.session.user || req.session.user.role !== "admin") return res.status(403).json({ error: "Admin access only." });
  next();
}

app.get("/api/me", (req, res) => res.json({ user: req.session.user || null }));

app.post("/api/signup", authLimiter, async (req, res) => {
  const username = String(req.body.username || "").trim().slice(0, 24);
  const email = String(req.body.email || "").trim().toLowerCase().slice(0, 254);
  const password = String(req.body.password || "");
  if (username.length < 2 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || password.length < 10) {
    return res.status(400).json({ error: "Use a name (2+ characters), valid email and password (10+ characters)." });
  }
  try {
    const hash = await bcrypt.hash(password, 12);
    const role = process.env.ADMIN_EMAIL && email === process.env.ADMIN_EMAIL.toLowerCase() ? "admin" : "user";
    const result = db.prepare("INSERT INTO users (username,email,password_hash,role) VALUES (?,?,?,?)")
      .run(username, email, hash, role);
    const user = safeUser(db.prepare("SELECT * FROM users WHERE id=?").get(result.lastInsertRowid));
    req.session.user = user;
    res.json({ user });
  } catch (e) {
    if (String(e).includes("UNIQUE")) return res.status(409).json({ error: "That email is already registered." });
    res.status(500).json({ error: "Could not create your account." });
  }
});

app.post("/api/login", authLimiter, async (req, res) => {
  const email = String(req.body.email || "").trim().toLowerCase();
  const password = String(req.body.password || "");
  const row = db.prepare("SELECT * FROM users WHERE email=?").get(email);
  if (!row || !(await bcrypt.compare(password, row.password_hash))) {
    return res.status(401).json({ error: "Email or password is incorrect." });
  }
  req.session.regenerate(err => {
    if (err) return res.status(500).json({ error: "Could not start session." });
    req.session.user = safeUser(row);
    res.json({ user: req.session.user });
  });
});

app.post("/api/logout", requireAuth, (req, res) => {
  req.session.destroy(() => {
    res.clearCookie("connect.sid", { sameSite: "strict" });
    res.json({ ok: true });
  });
});

app.get("/api/chat", (req, res) => {
  const rows = db.prepare(`
    SELECT m.id,m.username,m.body,m.created_at
    FROM messages m JOIN users u ON u.id=m.user_id
    ORDER BY m.id DESC LIMIT 60
  `).all().reverse();
  res.json({ messages: rows });
});

app.get("/api/admin/stats", requireAdmin, (req, res) => {
  res.json({
    users: db.prepare("SELECT COUNT(*) AS n FROM users").get().n,
    messages: db.prepare("SELECT COUNT(*) AS n FROM messages").get().n,
    admins: db.prepare("SELECT COUNT(*) AS n FROM users WHERE role='admin'").get().n
  });
});
app.get("/api/admin/users", requireAdmin, (req, res) => {
  res.json({ users: db.prepare("SELECT id,username,email,role,created_at FROM users ORDER BY id DESC LIMIT 200").all() });
});
app.get("/api/admin/messages", requireAdmin, (req, res) => {
  res.json({ messages: db.prepare("SELECT id,username,body,created_at FROM messages ORDER BY id DESC LIMIT 100").all() });
});
app.delete("/api/admin/messages/:id", requireAdmin, (req, res) => {
  db.prepare("DELETE FROM messages WHERE id=?").run(Number(req.params.id));
  io.emit("chat:deleted", Number(req.params.id));
  res.json({ ok: true });
});

io.engine.use(sessionMiddleware);
io.use((socket, next) => {
  if (!socket.request.session?.user) return next(new Error("Sign in to use live chat."));
  socket.user = socket.request.session.user;
  next();
});
io.on("connection", socket => {
  socket.on("chat:send", text => {
    if (typeof text !== "string") return;
    const body = text.trim().slice(0, 500);
    if (!body) return;
    const result = db.prepare("INSERT INTO messages (user_id,username,body) VALUES (?,?,?)")
      .run(socket.user.id, socket.user.username, body);
    const message = db.prepare("SELECT id,username,body,created_at FROM messages WHERE id=?").get(result.lastInsertRowid);
    io.emit("chat:new", message);
  });
});

server.listen(PORT, () => console.log(`LORDDEVIL is running at http://localhost:${PORT}`));

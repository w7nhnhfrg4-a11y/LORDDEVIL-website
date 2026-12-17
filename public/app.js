const $ = id => document.getElementById(id);
let currentUser = null, socket = null, signupMode = false, audioCtx = null, musicTimer = null, musicOn = false;
$("year").textContent = new Date().getFullYear();

async function api(url, options = {}) {
  const res = await fetch(url, { credentials: "same-origin", headers: { "Content-Type": "application/json", ...(options.headers || {}) }, ...options });
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(data.error || "Something went wrong.");
  return data;
}
let toastTimer;
function toast(message) {
  $("toast").textContent = message; $("toast").classList.add("show");
  clearTimeout(toastTimer); toastTimer = setTimeout(() => $("toast").classList.remove("show"), 2800);
}
function escapeHTML(value) {
  return String(value).replace(/[&<>"']/g, c => ({ "&":"&", "<":"<", ">":">", '"':""", "'":"&#39;" }[c]));
}
function openAuth(mode = false) {
  signupMode = mode; updateAuthMode(); $("auth-modal").showModal();
}
function updateAuthMode() {
  $("auth-title").innerHTML = signupMode ? 'CREATE <span class="red">ACCOUNT.</span>' : 'SIGN <span class="red">IN.</span>';
  $("name-field").classList.toggle("hidden", !signupMode);
  $("auth-name").required = signupMode;
  $("auth-password").autocomplete = signupMode ? "new-password" : "current-password";
  $("auth-submit").textContent = signupMode ? "CREATE ACCOUNT ↗" : "SIGN IN ↗";
  $("switch-label").textContent = signupMode ? "Already a member?" : "New here?";
  $("switch-mode").textContent = signupMode ? "Sign in" : "Create an account";
}
$("auth-open").onclick = () => openAuth(false);
$("hero-auth").onclick = $("community-auth").onclick = () => openAuth(true);
$("modal-close").onclick = () => $("auth-modal").close();
$("switch-mode").onclick = () => { signupMode = !signupMode; updateAuthMode(); };
$("auth-form").onsubmit = async e => {
  e.preventDefault();
  const payload = { email: $("auth-email").value, password: $("auth-password").value };
  if (signupMode) payload.username = $("auth-name").value;
  try {
    const result = await api(signupMode ? "/api/signup" : "/api/login", { method: "POST", body: JSON.stringify(payload) });
    $("auth-modal").close(); $("auth-form").reset(); await setUser(result.user); toast("Welcome, " + result.user.username + ".");
  } catch (err) { toast(err.message); }
};
$("logout").onclick = async () => {
  try { await api("/api/logout", { method: "POST" }); if (socket) socket.disconnect(); await setUser(null); toast("You have signed out."); }
  catch (err) { toast(err.message); }
};

async function setUser(user) {
  currentUser = user;
  $("auth-open").classList.toggle("hidden", !!user);
  $("logout").classList.toggle("hidden", !user);
  $("user-chip").classList.toggle("hidden", !user);
  $("user-chip").textContent = user ? "HI, " + user.username.toUpperCase() : "";
  $("chat-input").disabled = !user; $("chat-send").disabled = !user;
  $("chat-input").placeholder = user ? "Write a message..." : "Sign in to send a message...";
  $("chat-status").textContent = user ? "Connected as " + user.username : "Sign in to connect";
  $("admin").classList.toggle("hidden", !user || user.role !== "admin");
  if (socket) { socket.disconnect(); socket = null; }
  await loadChat();
  if (user) connectChat();
  if (user?.role === "admin") loadAdmin();
}
async function loadChat() {
  try { const data = await api("/api/chat"); $("chat-messages").innerHTML = ""; data.messages.forEach(renderMessage); }
  catch (_) { $("chat-messages").innerHTML = '<div class="empty-chat">Sign in to join the conversation.</div>'; }
}
function renderMessage(m) {
  const box = document.createElement("div"); box.className = "chat-message"; box.dataset.id = m.id;
  box.innerHTML = `<b>${escapeHTML(m.username)}</b><span>${escapeHTML(m.body)}</span><time>${escapeHTML(m.created_at)}</time>`;
  $("chat-messages").appendChild(box); $("chat-messages").scrollTop = $("chat-messages").scrollHeight;
}
function connectChat() {
  socket = io();
  socket.on("connect", () => $("chat-status").textContent = "Live connection active");
  socket.on("connect_error", () => $("chat-status").textContent = "Reconnect or sign in again");
  socket.on("chat:new", renderMessage);
  socket.on("chat:deleted", id => document.querySelector(`.chat-message[data-id="${id}"]`)?.remove());
}
$("chat-form").onsubmit = e => {
  e.preventDefault();
  const text = $("chat-input").value.trim();
  if (!text || !socket) return;
  socket.emit("chat:send", text);
  $("chat-input").value = "";
};

async function loadAdmin() {
  try {
    const stats = await api("/api/admin/stats");
    $("stat-users").textContent = stats.users;
    $("stat-messages").textContent = stats.messages;
    $("stat-admins").textContent = stats.admins;
    const users = await api("/api/admin/users");
    $("admin-users").innerHTML = users.users.map(u => `<div class="admin-row"><b>${escapeHTML(u.username)}</b><span>${escapeHTML(u.email)}</span><small>${escapeHTML(u.role)} · ${escapeHTML(u.created_at)}</small></div>`).join("") || "No members yet.";
    const msgs = await api("/api/admin/messages");
    $("admin-messages").innerHTML = msgs.messages.map(m => `<div class="admin-row" data-id="${m.id}"><b>${escapeHTML(m.username)}</b><span>${escapeHTML(m.body)}</span><small>${escapeHTML(m.created_at)}</small><button class="btn-delete" data-id="${m.id}">Delete</button></div>`).join("") || "No messages.";
    document.querySelectorAll(".btn-delete").forEach(btn => btn.onclick = async () => {
      try { await api("/api/admin/messages/" + btn.dataset.id, { method: "DELETE" }); btn.closest(".admin-row").remove(); toast("Message deleted."); }
      catch (err) { toast(err.message); }
    });
  } catch (err) { toast(err.message); }
}

// Music (Web Audio ambient)
function startMusic() {
  if (musicOn) return;
  audioCtx = new (window.AudioContext || window.webkitAudioContext)();
  const playTone = (freq, start, dur, type = "sine", vol = 0.03) => {
    const o = audioCtx.createOscillator();
    const g = audioCtx.createGain();
    o.type = type; o.frequency.value = freq;
    g.gain.setValueAtTime(0, start);
    g.gain.linearRampToValueAtTime(vol, start + 0.05);
    g.gain.exponentialRampToValueAtTime(0.001, start + dur);
    o.connect(g); g.connect(audioCtx.destination);
    o.start(start); o.stop(start + dur + 0.1);
  };
  const loop = () => {
    if (!musicOn) return;
    const t = audioCtx.currentTime;
    playTone(110, t, 2.5, "sine", 0.025);
    playTone(164.8, t + 0.4, 2, "triangle", 0.015);
    playTone(220, t + 1.2, 1.8, "sine", 0.02);
    musicTimer = setTimeout(loop, 3200);
  };
  musicOn = true; loop();
  $("music-label").textContent = "SOUND ON";
}
function stopMusic() {
  musicOn = false;
  clearTimeout(musicTimer);
  if (audioCtx) audioCtx.close();
  $("music-label").textContent = "SOUND OFF";
}
$("music-toggle").onclick = () => musicOn ? stopMusic() : startMusic();

// Mobile menu + scroll reveal
$("menu-toggle").onclick = () => document.body.classList.toggle("nav-open");
document.querySelectorAll("nav a").forEach(a => a.onclick = () => document.body.classList.remove("nav-open"));
const reveals = document.querySelectorAll(".reveal");
const ioReveal = new IntersectionObserver(entries => {
  entries.forEach(e => { if (e.isIntersecting) e.target.classList.add("visible"); });
}, { threshold: 0.15 });
reveals.forEach(el => ioReveal.observe(el));

// Init
(async () => {
  try { const data = await api("/api/me"); await setUser(data.user); }
  catch (_) { await setUser(null); }
})();

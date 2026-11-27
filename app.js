/* ══════════════════════════════════════════════════════════════
   유령의성 피클 합동 비서실 · app.js
   ──────────────────────────────────────────────────────────────
   · 체험 모드: localStorage 에 저장, 새로 고침해도 유지
   · Firebase Realtime Database 연결 시 REST(/messages /agents /tasks)
     로 짧은 주기 동기화 → 실시간 다중 접속
   ══════════════════════════════════════════════════════════════ */
(function () {
  "use strict";

  const CFG = window.PICKLE_CONFIG || {};
  const ZONES = CFG.zones || [];
  const SYNC_MS = CFG.syncIntervalMs || 1500;
  const LS = { msg: "hpo.messages", agents: "hpo.agents", tasks: "hpo.tasks", db: "hpo.db" };

  const GLYPHS = ["ㄱ", "ㄴ", "ㄷ", "ㄹ", "ㅁ", "ㅂ", "ㅅ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ"];
  const COLORS = ["#f6c945", "#a99bff", "#78e0c8", "#ff9ecd", "#9ad8ff", "#ffb37a", "#c9f26d", "#ff8d8d", "#e7d7ff", "#8fb0ff"];

  /* 구역 클릭 영역(%) — 지도 그림에 맞춰 둔 값 */
  const ZONE_BOUNDS = {
    library: { l: 0.8, t: 38, w: 32.8, h: 54 },
    hall:    { l: 34.0, t: 40, w: 32.0, h: 50 },
    lounge:  { l: 66.4, t: 38, w: 32.8, h: 54 }
  };

  /* ── DOM ─────────────────────────────────────────────────── */
  const $ = (id) => document.getElementById(id);
  const mapEl = $("map");
  const zonesEl = $("zones");
  const charsEl = $("chars");
  const messagesEl = $("messages");
  const mentionsEl = $("mentions");
  const columnsEl = $("columns");
  const chatForm = $("chatForm");
  const chatInput = $("chatInput");
  const toastEl = $("toast");
  const connBadge = $("connBadge");
  const connText = $("connText");
  const syncPill = $("syncPill");

  /* ── 상태 ────────────────────────────────────────────────── */
  const state = {
    messages: {},
    agents: {},
    tasks: {},
    selected: null,
    base: "",
    live: false,
    lastError: ""
  };
  const chars = new Map();

  /* ══════════════════════════════════════════════════════════
     유틸
     ══════════════════════════════════════════════════════════ */
  const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
  const uid = (p) => p + "_" + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  const nowMs = () => Date.now();
  const esc = (s) =>
    String(s == null ? "" : s).replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
  const zoneById = (id) => ZONES.find((z) => z.id === id) || ZONES[0];
  const agentOf = (id) => state.agents[id] || null;
  /* 받침에 맞는 조사 (…로 / …으로) */
  function josaRo(word) {
    const t = String(word || "").trim();
    if (!t) return "로";
    const c = t.charCodeAt(t.length - 1);
    if (c < 0xac00 || c > 0xd7a3) return "로";
    const jong = (c - 0xac00) % 28;
    return jong === 0 || jong === 8 ? "로" : "으로";
  }

  const fmtTime = (ts) =>
    new Date(ts || Date.now()).toLocaleTimeString("ko-KR", { hour: "2-digit", minute: "2-digit", hour12: false });

  function readJSON(key, fallback) {
    try { const raw = localStorage.getItem(key); return raw ? JSON.parse(raw) : fallback; } catch (e) { return fallback; }
  }
  function writeJSON(key, val) {
    try { localStorage.setItem(key, JSON.stringify(val)); } catch (e) { /* 저장 공간 부족 등은 무시 */ }
  }

  let toastTimer = null;
  function toast(msg) {
    if (!toastEl) return;
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => toastEl.classList.remove("show"), 2600);
  }

  /* ══════════════════════════════════════════════════════════
     기본 데이터 / 로컬 저장
     ══════════════════════════════════════════════════════════ */
  function defaultAgents() {
    const out = {};
    (CFG.defaultAgents || []).forEach((a) => { out[a.id] = Object.assign({}, a); });
    return out;
  }
  function defaultTasks() {
    const out = {};
    const base = nowMs();
    (CFG.defaultTasks || []).forEach((t, i) => { out[t.id] = Object.assign({ ts: base - (i + 1) * 60000 }, t); });
    return out;
  }
  function defaultMessages() {
    const out = {};
    const base = nowMs();
    (CFG.welcome || []).forEach((m, i) => {
      const a = (defaultAgents())[m.fromId] || {};
      const id = "welcome_" + i;
      out[id] = { id, from: a.name || "비서실", fromId: m.fromId || "", text: m.text, ts: base - (CFG.welcome.length - i) * 60000 };
    });
    return out;
  }
  function defaultStateObj() {
    return { messages: defaultMessages(), agents: defaultAgents(), tasks: defaultTasks() };
  }

  function saveLocal() {
    writeJSON(LS.msg, state.messages);
    writeJSON(LS.agents, state.agents);
    writeJSON(LS.tasks, state.tasks);
  }

  function loadLocal() {
    const d = defaultStateObj();
    const m = readJSON(LS.msg, null);
    const a = readJSON(LS.agents, null);
    const t = readJSON(LS.tasks, null);
    state.messages = m && typeof m === "object" ? m : d.messages;
    state.agents = a && typeof a === "object" && Object.keys(a).length ? a : d.agents;
    state.tasks = t && typeof t === "object" ? t : d.tasks;
  }

  /* ══════════════════════════════════════════════════════════
     Firebase Realtime Database (REST)
     ══════════════════════════════════════════════════════════ */
  const DB = {
    base: "",
    normalize(raw) {
      let s = String(raw || "").trim();
      if (!s) return "";
      if (!/^https?:\/\//i.test(s)) s = "https://" + s;
      s = s.replace(/\.json$/i, "").replace(/\/+$/, "");
      try { new URL(s); } catch (e) { return ""; }
      return s;
    },
    url(path) { return this.base + "/" + path + ".json"; },
    async get(path) {
      const r = await fetch(this.url(path), { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      const txt = await r.text();
      return txt ? JSON.parse(txt) : null;
    },
    async put(path, val) {
      const r = await fetch(this.url(path), {
        method: "PUT", headers: { "Content-Type": "application/json" }, body: JSON.stringify(val)
      });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return true;
    },
    async del(path) {
      const r = await fetch(this.url(path), { method: "DELETE" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      return true;
    }
  };

  let syncTimer = null;
  let syncBusy = false;
  let lastSig = "";

  function setBadge(kind, text) {
    connBadge.classList.remove("demo", "live", "error");
    connBadge.classList.add(kind);
    connText.textContent = text;
    syncPill.classList.toggle("live", kind === "live");
    syncPill.textContent = kind === "live" ? "실시간 동기화" : "로컬 저장";
    state.live = kind === "live";
  }

  function objMap(v) {
    const out = {};
    if (v && typeof v === "object") {
      Object.keys(v).forEach((k) => {
        if (v[k] && typeof v[k] === "object") out[k] = Object.assign({ id: k }, v[k]);
      });
    }
    return out;
  }

  async function seedRemote(st) {
    await DB.put("agents", st.agents);
    await DB.put("tasks", st.tasks);
    await DB.put("messages", st.messages);
    lastSig = "";
  }

  async function syncOnce(force) {
    if (!DB.base || syncBusy) return;
    syncBusy = true;
    try {
      const [m, a, t] = await Promise.all([DB.get("messages"), DB.get("agents"), DB.get("tasks")]);
      const sig = JSON.stringify([m, a, t]);
      if (!force && sig === lastSig) { setBadge("live", "실시간 연결 · " + hostOf(DB.base)); return; }
      lastSig = sig;

      if (a == null && t == null && m == null) {
        await seedRemote(defaultStateObj());
        lastSig = "";
      } else {
        state.agents = objMap(a);
        state.tasks = objMap(t);
        state.messages = objMap(m);
        if (!Object.keys(state.agents).length) {
          state.agents = defaultAgents();
          await DB.put("agents", state.agents);
        }
      }
      renderAll();
      setBadge("live", "실시간 연결 · " + hostOf(DB.base));
    } catch (e) {
      state.lastError = e.message || String(e);
      setBadge("error", "연결 오류 · " + state.lastError);
    } finally {
      syncBusy = false;
    }
  }

  function hostOf(url) {
    try { return new URL(url).host; } catch (e) { return url; }
  }

  function startPolling() {
    stopPolling();
    syncTimer = setInterval(() => syncOnce(false), SYNC_MS);
  }
  function stopPolling() {
    if (syncTimer) { clearInterval(syncTimer); syncTimer = null; }
  }

  async function connectBase(raw, opts) {
    const url = DB.normalize(raw);
    const silent = opts && opts.silent;
    if (!url) {
      if (!silent) setDbStatus("Database URL을 입력해 주세요.", "err");
      return false;
    }
    try {
      const r = await fetch(url + "/agents.json", { cache: "no-store" });
      if (!r.ok) throw new Error("HTTP " + r.status);
      DB.base = url;
      state.base = url;
      writeJSON(LS.db, url);
      await syncOnce(true);
      startPolling();
      setDbStatus("연결되었습니다 · " + hostOf(url), "ok");
      saveLocal();
      return true;
    } catch (e) {
      DB.base = "";
      state.base = "";
      setBadge("demo", "체험 모드 · Firebase 연결 전");
      setDbStatus("연결 실패: " + (e.message || e) + " · URL과 보안 규칙(.read/.write)을 확인해 주세요.", "err");
      return false;
    }
  }

  function disconnect() {
    DB.base = "";
    state.base = "";
    stopPolling();
    lastSig = "";
    try { localStorage.removeItem(LS.db); } catch (e) { /* noop */ }
    setBadge("demo", "체험 모드 · Firebase 연결 전");
    setDbStatus("연결을 해제했습니다. 이 브라우저에서만 동작합니다.", "");
    toast("연결을 해제했습니다");
  }

  /* ══════════════════════════════════════════════════════════
     지도 · 캐릭터
     ══════════════════════════════════════════════════════════ */
  function buildZones() {
    zonesEl.innerHTML = "";
    ZONES.forEach((z) => {
      const b = ZONE_BOUNDS[z.id] || { l: 10, t: 40, w: 20, h: 50 };
      const d = document.createElement("div");
      d.className = "zone";
      d.dataset.zone = z.id;
      d.tabIndex = 0;
      d.setAttribute("role", "button");
      d.setAttribute("aria-label", z.name + " — 이 방으로 피클을 보냅니다");
      d.style.cssText = `left:${b.l}%;top:${b.t}%;width:${b.w}%;height:${b.h}%`;
      const lbl = document.createElement("div");
      lbl.className = "zone-label";
      lbl.innerHTML = `${esc(z.name)}<small>${esc(z.sub || "")}</small>`;
      lbl.style.cssText = "left:" + z.x + "%;top:96.4%;";
      zonesEl.appendChild(lbl);
      d.addEventListener("click", (e) => { e.stopPropagation(); onZoneClick(z.id); });
      d.addEventListener("keydown", (e) => {
        if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onZoneClick(z.id); }
      });
      zonesEl.appendChild(d);
    });
  }

  function zoneSlots(z) {
    return z && z.slots && z.slots.length ? z.slots : [[z.x, z.y]];
  }

  /* 구역 안에서 가장 붐비지 않은 자리를 고른다. spread 는 흔들림 정도(0~1) */
  function pointInZone(zId, spread, exceptId) {
    const z = zoneById(zId);
    const list = zoneSlots(z);
    let best = list[0], bestScore = -1;
    list.forEach((s) => {
      let nearest = 99;
      chars.forEach((c) => {
        if (c.id === exceptId) return;
        const a = agentOf(c.id);
        if (!a || (a.zone || "hall") !== z.id) return;
        const d = Math.hypot(c.nx * 100 - s[0], (c.ny * 100 - s[1]) * 1.7);
        if (d < nearest) nearest = d;
      });
      const score = nearest + Math.random() * 8;
      if (score > bestScore) { bestScore = score; best = s; }
    });
    const j = spread == null ? 0.8 : spread;
    return {
      x: clamp((best[0] + (Math.random() - 0.5) * 4.4 * j) / 100, 0.04, 0.96),
      y: clamp((best[1] + (Math.random() - 0.5) * 2.4 * j) / 100, 0.42, 0.965)
    };
  }

  /* 구역 안에서 가장 한산한 자리를 이 피클의 자리로 정한다 (겹침 방지) */
  const SLOT_SHIFT = [0, -4.2, 4.2, -8.4, 8.4, -12.6, 12.6];
  function assignSlot(c, zoneId) {
    const z = zoneById(zoneId || "hall");
    const list = zoneSlots(z);
    const occ = list.map(() => 0);
    chars.forEach((o) => {
      if (o === c) return;
      const a = agentOf(o.id);
      if (!a || (a.zone || "hall") !== z.id) return;
      if (o.slotIndex != null && occ[o.slotIndex] !== undefined) occ[o.slotIndex]++;
    });
    let idx = 0;
    for (let i = 1; i < occ.length; i++) if (occ[i] < occ[idx]) idx = i;
    c.slotIndex = idx;
    c.slotX = list[idx][0] + SLOT_SHIFT[Math.min(occ[idx], SLOT_SHIFT.length - 1)];
    c.slotY = list[idx][1];
    return {
      x: clamp(c.slotX / 100, 0.04, 0.96),
      y: clamp(c.slotY / 100, 0.42, 0.965)
    };
  }

  function createChar(a) {
    const el = document.createElement("div");
    el.className = "pickle";
    el.dataset.id = a.id;
    el.tabIndex = 0;
    el.setAttribute("role", "button");
    el.innerHTML =
      '<div class="shadow"></div>' +
      '<div class="body"><span class="glyph"></span>' +
      '<div class="eyes"><span class="eye"></span><span class="eye"></span></div></div>' +
      '<div class="name"></div><div class="bubble"></div>';
    charsEl.appendChild(el);

    const c = {
      id: a.id, el,
      nx: 0.5, ny: 0.8, tnx: null, tny: null, slotIndex: null, slotX: 50, slotY: 80,
      speed: 0.085, nextWander: nowMs() + 2500 + Math.random() * 4000
    };
    chars.set(a.id, c);
    const p = assignSlot(c, a.zone || "hall");
    c.nx = p.x; c.ny = p.y;
    applyMeta(c);
    renderPos(c);

    el.addEventListener("click", (e) => { e.stopPropagation(); onPickleClick(a.id); });
    el.addEventListener("keydown", (e) => {
      if (e.key === "Enter" || e.key === " ") { e.preventDefault(); onPickleClick(a.id); }
    });
    return c;
  }

  function applyMeta(c) {
    const a = agentOf(c.id);
    if (!a) return;
    const g = c.el.querySelector(".glyph");
    const nm = c.el.querySelector(".name");
    g.textContent = a.glyph || "ㅇ";
    g.style.color = a.color || "#f6c945";
    c.el.style.setProperty("--pc", a.color || "#f6c945");
    nm.textContent = a.name || "피클";
    c.el.setAttribute("aria-label", (a.name || "피클") + " — " + (a.role || "") + ". 상태 보기");
  }

  function ensureCharacters() {
    const ids = Object.keys(state.agents);
    ids.forEach((id) => {
      if (!chars.has(id)) createChar(state.agents[id]);
      else applyMeta(chars.get(id));
    });
    Array.from(chars.keys()).forEach((id) => {
      if (!state.agents[id]) { chars.get(id).el.remove(); chars.delete(id); }
    });
  }

  function renderPos(c) {
    const W = mapEl.clientWidth, H = mapEl.clientHeight;
    if (!W || !H) return;
    c.el.style.transform = `translate3d(${(c.nx * W).toFixed(1)}px, ${(c.ny * H).toFixed(1)}px, 0) translate(-50%, -100%)`;
    c.el.style.zIndex = String(100 + Math.round(c.ny * 400));
  }

  function walkTo(c, x, y, speed) {
    c.tnx = x; c.tny = y;
    if (speed) c.speed = speed;
    c.el.classList.add("walking");
  }

  function wander(c) {
    const jx = (Math.random() - 0.5) * 3.4;
    const jy = (Math.random() - 0.5) * 1.8;
    walkTo(c,
      clamp((c.slotX + jx) / 100, 0.04, 0.96),
      clamp((c.slotY + jy) / 100, 0.42, 0.965), 0.045);
    c.nextWander = nowMs() + 5000 + Math.random() * 7000;
  }

  let lastFrame = performance.now();
  function frame(t) {
    const dt = Math.min(0.05, Math.max(0.001, (t - lastFrame) / 1000));
    lastFrame = t;
    if (document.visibilityState !== "hidden") {
      const W = mapEl.clientWidth, H = mapEl.clientHeight;
      const now = nowMs();
      chars.forEach((c) => {
        if (c.tnx != null) {
          const dx = (c.tnx - c.nx) * W;
          const dy = (c.tny - c.ny) * H;
          const dist = Math.hypot(dx, dy);
          const step = c.speed * (W || 800) * dt;
          if (dist <= step || dist < 1.5) {
            c.nx = c.tnx; c.ny = c.tny; c.tnx = c.tny = null;
            c.el.classList.remove("walking");
            c.nextWander = now + 4000 + Math.random() * 6000;
          } else {
            c.nx += (dx / dist) * step / W;
            c.ny += (dy / dist) * step / H;
          }
          renderPos(c);
        } else if (now > c.nextWander) {
          wander(c);
        }
      });
    }
    requestAnimationFrame(frame);
  }

  /* ── 캐릭터 말풍선 ──────────────────────────────────────── */
  const bubbleTimers = new Map();
  function showBubble(c, html, ms) {
    const b = c.el.querySelector(".bubble");
    b.innerHTML = html;
    c.el.classList.add("show-bubble");
    clearTimeout(bubbleTimers.get(c.id));
    bubbleTimers.set(c.id, setTimeout(() => c.el.classList.remove("show-bubble"), ms || 5200));
  }

  function statusHTML(a) {
    return `<b>${esc(a.name)}</b> <span style="opacity:.6">· ${esc(a.role || "피클")}</span><br>${esc(a.status || "일하는 중")}`;
  }

  /* ── 클릭 동작 ──────────────────────────────────────────── */
  function onPickleClick(id) {
    const c = chars.get(id);
    const a = agentOf(id);
    if (!c || !a) return;
    if (state.selected === id) {
      c.el.classList.remove("selected");
      state.selected = null;
      mapEl.classList.remove("selecting");
      return;
    }
    chars.forEach((cc) => cc.el.classList.remove("selected"));
    state.selected = id;
    c.el.classList.add("selected");
    mapEl.classList.add("selecting");
    showBubble(c, statusHTML(a), 5000);
  }

  function clearSelection() {
    chars.forEach((c) => c.el.classList.remove("selected"));
    state.selected = null;
    mapEl.classList.remove("selecting");
  }

  function onZoneClick(zoneId) {
    const z = zoneById(zoneId);
    if (!state.selected) {
      toast(`${z.name} · 피클을 먼저 누르면 이 방으로 걸어갑니다`);
      return;
    }
    const a = agentOf(state.selected);
    const c = chars.get(state.selected);
    if (!a || !c) return;
    a.zone = zoneId;
    const p = assignSlot(c, zoneId);
    walkTo(c, p.x, p.y, 0.1);
    a.status = (z.activities && z.activities[Math.floor(Math.random() * z.activities.length)]) || (z.name + "에서 일하는 중");
    saveAgent(a);
    showBubble(c, `<b>${esc(a.name)}</b><br>${esc(z.name)}${josaRo(z.name)} 걸어갑니다`, 3600);
    setTimeout(() => { const cc = chars.get(a.id); if (cc) showBubble(cc, statusHTML(agentOf(a.id) || a), 5000); }, 1500);
    clearSelection();
  }

  function gatherAll() {
    Object.keys(state.agents).forEach((id) => {
      const a = agentOf(id);
      if (a) { a.zone = "hall"; a.status = "회의실에 모였습니다"; saveAgent(a); }
    });
    Object.keys(state.agents).forEach((id) => {
      const c = chars.get(id);
      const a = agentOf(id);
      if (!c || !a) return;
      const p = assignSlot(c, "hall");
      walkTo(c, p.x, p.y, 0.11);
      showBubble(c, `<b>${esc(a.name)}</b><br>대회의실로 모입니다`, 3000);
    });
    toast("성의 종을 울렸습니다 · 모두 대회의실로 모입니다");
    clearSelection();
  }

  /* ══════════════════════════════════════════════════════════
     채팅
     ══════════════════════════════════════════════════════════ */
  function fmtText(text) {
    let s = esc(text);
    const names = Object.values(state.agents)
      .map((a) => a.name)
      .filter(Boolean)
      .sort((a, b) => b.length - a.length);
    names.forEach((n) => {
      const token = "@" + esc(n);
      s = s.split(token).join(`<span class="mention">${token}</span>`);
    });
    if (s.indexOf("@전체") !== -1) s = s.split("@전체").join('<span class="mention">@전체</span>');
    return s;
  }

  function msgHTML(m) {
    const me = m.fromId === "user" || (CFG.user && m.from === CFG.user.name);
    const a = m.fromId ? state.agents[m.fromId] : null;
    const glyph = a ? a.glyph : me ? "나" : "✦";
    const color = a ? a.color : me ? "#b9a6ff" : "#cfc4e8";
    const size = me ? "12px" : "";
    return `<div class="msg${me ? " me" : ""}">
      <div class="av ghost" style="color:${color};font-size:${size || "16px"}">${esc(glyph)}</div>
      <div class="col">
        <div class="meta">
          <span class="who">${esc(m.from || "피클")}</span>
          ${a && a.role ? `<span class="role">${esc(a.role)}</span>` : ""}
          <span class="time">${fmtTime(m.ts)}</span>
        </div>
        <div class="text">${fmtText(m.text || "")}</div>
      </div>
    </div>`;
  }

  function renderMessages(forceBottom) {
    const list = Object.values(state.messages)
      .filter((m) => m && m.text)
      .sort((a, b) => (a.ts || 0) - (b.ts || 0))
      .slice(-200);
    const nearBottom = messagesEl.scrollHeight - messagesEl.scrollTop - messagesEl.clientHeight < 90;
    messagesEl.innerHTML = list.map(msgHTML).join("") || '<div class="empty">아직 아무 말도 없습니다.</div>';
    if (forceBottom || nearBottom) messagesEl.scrollTop = messagesEl.scrollHeight;
  }

  function renderMentionChips() {
    const list = Object.values(state.agents);
    mentionsEl.innerHTML =
      list.map((a) => `<button class="mchip" type="button" data-mention="${esc(a.name)}"><span class="g" style="color:${esc(a.color || "#f6c945")}">${esc(a.glyph || "")}</span>@${esc(a.name)}</button>`).join("") +
      (list.length > 1 ? '<button class="mchip" type="button" data-mention="전체">@전체</button>' : "");
  }

  function insertMention(name) {
    const token = "@" + name + " ";
    const el = chatInput;
    const s = el.selectionStart || 0;
    const e = el.selectionEnd || 0;
    const v = el.value;
    el.value = v.slice(0, s) + token + v.slice(e);
    el.focus();
    const pos = s + token.length;
    el.setSelectionRange(pos, pos);
  }

  function findMentions(text) {
    const found = [];
    if (text.indexOf("@전체") !== -1) return Object.keys(state.agents);
    Object.keys(state.agents).forEach((id) => {
      const a = state.agents[id];
      if (a && a.name && text.indexOf("@" + a.name) !== -1) found.push(id);
    });
    return found;
  }

  let replyQueue = Promise.resolve();

  function speakAsAgent(agentId, text) {
    const a = agentOf(agentId);
    if (!a) return;
    const msg = { id: uid("m"), from: a.name, fromId: a.id, text: text, ts: nowMs() };
    state.messages[msg.id] = msg;
    renderMessages(true);
    saveLocal();
    if (DB.base) DB.put("messages/" + msg.id, msg).catch(() => { /* 다음 폴링에서 재시도 */ });
  }

  function respondTo(ids, text) {
    ids.slice(0, 3).forEach((id, i) => {
      const a = agentOf(id);
      if (!a) return;
      const delay = 700 + i * 900;
      setTimeout(() => {
        const c = chars.get(id);
        if (c) {
          const z = zoneById("hall");
          const p = pointInZone("hall", 0.55);
          walkTo(c, p.x, p.y, 0.12);
          a.zone = "hall";
          const replies = CFG.replies || [];
          const reply = replies[(text.length + i + id.length) % Math.max(1, replies.length)] || "부르셨습니까, 주인님.";
          showBubble(c, `<b>${esc(a.name)}</b><br>${esc(reply)}`, 5000);
          setTimeout(() => speakAsAgent(id, reply), 900);
        } else {
          speakAsAgent(id, (CFG.replies || ["부르셨습니까, 주인님."])[0]);
        }
      }, delay);
    });
  }

  function sendMessage(raw) {
    const text = String(raw || "").trim();
    if (!text) return;
    const msg = { id: uid("m"), from: CFG.user.name || "나", fromId: "user", text: text, ts: nowMs() };
    state.messages[msg.id] = msg;
    renderMessages(true);
    saveLocal();
    if (DB.base) DB.put("messages/" + msg.id, msg).catch(() => toast("전송이 지연되고 있습니다 · 연결을 확인해 주세요"));
    const ids = findMentions(text);
    if (ids.length) respondTo(ids, text);
  }

  /* ══════════════════════════════════════════════════════════
     업무 보드
     ══════════════════════════════════════════════════════════ */
  const COLUMNS = [
    { id: "todo", name: "할 일", cls: "col-todo" },
    { id: "doing", name: "진행 중", cls: "col-doing" },
    { id: "done", name: "완료", cls: "col-done" }
  ];

  function saveTask(t) {
    saveLocal();
    if (DB.base) DB.put("tasks/" + t.id, t).catch(() => toast("보드 동기화 실패"));
  }

  function renderBoard() {
    const all = Object.values(state.tasks);
    columnsEl.innerHTML = COLUMNS.map((col) => {
      const list = all.filter((t) => (t.status || "todo") === col.id).sort((a, b) => (b.ts || 0) - (a.ts || 0));
      return `<div class="column ${col.cls}" data-status="${col.id}">
        <div class="col-head"><span class="name">${col.name}</span><span class="cnt">${list.length}</span><span class="bar"></span></div>
        <div class="tasks">${list.length ? list.map(taskHTML).join("") : '<div class="empty">비어 있음</div>'}</div>
      </div>`;
    }).join("");
  }

  function taskHTML(t) {
    const a = t.assignee ? state.agents[t.assignee] : null;
    return `<div class="task ${t.status === "done" ? "done" : ""}" draggable="true" data-task="${esc(t.id)}">
      <div class="t">${esc(t.title)}</div>
      <div class="foot-row">
        ${a ? `<span class="who"><span class="g" style="color:${esc(a.color)}">${esc(a.glyph)}</span>${esc(a.name)}</span>` : '<span class="who">담당 없음</span>'}
        <span class="acts">
          <button type="button" data-act="left" title="왼쪽 칸으로" aria-label="왼쪽 칸으로">‹</button>
          <button type="button" data-act="right" title="오른쪽 칸으로" aria-label="오른쪽 칸으로">›</button>
          <button type="button" data-act="del" title="지우기" aria-label="지우기">✕</button>
        </span>
      </div>
    </div>`;
  }

  function moveTask(id, dir) {
    const t = state.tasks[id];
    if (!t) return;
    const idx = COLUMNS.findIndex((c) => c.id === (t.status || "todo"));
    const next = COLUMNS[clamp(idx + dir, 0, COLUMNS.length - 1)];
    if (!next || next.id === t.status) return;
    t.status = next.id;
    saveTask(t);
    renderBoard();
  }

  function deleteTask(id) {
    if (!state.tasks[id]) return;
    delete state.tasks[id];
    saveLocal();
    if (DB.base) DB.del("tasks/" + id).catch(() => toast("삭제 동기화 실패"));
    renderBoard();
  }

  function addTask(title, assignee) {
    const t = { id: uid("t"), title: title, status: "todo", assignee: assignee || "", ts: nowMs() };
    state.tasks[t.id] = t;
    saveTask(t);
    renderBoard();
    return t;
  }

  function renderAssigneeSelect() {
    const sel = $("taskAssignee");
    const prev = sel.value;
    sel.innerHTML = '<option value="">담당 없음</option>' +
      Object.values(state.agents).map((a) => `<option value="${esc(a.id)}">${esc(a.name)}</option>`).join("");
    if (prev) sel.value = prev;
  }

  /* ══════════════════════════════════════════════════════════
     범례 · 전체 렌더
     ══════════════════════════════════════════════════════════ */
  function renderLegend() {
    const lg = $("legend");
    const people = Object.values(state.agents)
      .map((a) => `<span class="lg"><span class="sw" style="color:${esc(a.color || "#f6c945")}">${esc(a.glyph || "")}</span>${esc(a.name)}</span>`)
      .join("");
    const zs = ZONES.map((z) => `<span class="zl">${esc(z.name)}</span>`).join("");
    lg.innerHTML = people + `<span class="zones-lg">${zs}</span>`;
  }

  function renderAll() {
    ensureCharacters();
    renderMessages();
    renderMentionChips();
    renderBoard();
    renderAssigneeSelect();
    renderLegend();
  }

  /* ══════════════════════════════════════════════════════════
     모달
     ══════════════════════════════════════════════════════════ */
  const dbModal = $("dbModal");
  const joinModal = $("joinModal");

  function setDbStatus(msg, kind) {
    const el = $("dbStatus");
    el.textContent = msg || "";
    el.className = "status" + (kind ? " " + kind : "");
  }

  function openModal(el) {
    el.hidden = false;
    const first = el.querySelector("input,button");
    if (first) setTimeout(() => first.focus(), 30);
  }
  function closeModal(el) { el.hidden = true; }

  document.addEventListener("keydown", (e) => {
    if (e.key === "Escape") { closeModal(dbModal); closeModal(joinModal); clearSelection(); }
  });
  document.querySelectorAll("[data-close]").forEach((b) => {
    b.addEventListener("click", () => { closeModal(dbModal); closeModal(joinModal); });
  });
  [dbModal, joinModal].forEach((m) => {
    m.addEventListener("click", (e) => { if (e.target === m) closeModal(m); });
  });

  /* ── 합류 모달 ─────────────────────────────────────────── */
  const joinState = { glyph: "ㅅ", color: COLORS[0], name: "", role: "" };

  function buildJoinUI() {
    const grid = $("glyphGrid");
    grid.innerHTML = GLYPHS.map((g) => `<button type="button" data-glyph="${g}">${g}</button>`).join("");
    grid.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-glyph]");
      if (!b) return;
      joinState.glyph = b.dataset.glyph;
      syncJoinUI();
    });
    const sw = $("swatches");
    sw.innerHTML = COLORS.map((c) => `<button type="button" class="swatch" data-color="${c}" style="background:${c}"></button>`).join("");
    sw.addEventListener("click", (e) => {
      const b = e.target.closest("button[data-color]");
      if (!b) return;
      joinState.color = b.dataset.color;
      syncJoinUI();
    });
  }

  function syncJoinUI() {
    document.querySelectorAll("#glyphGrid button").forEach((b) => b.classList.toggle("on", b.dataset.glyph === joinState.glyph));
    document.querySelectorAll("#swatches .swatch").forEach((b) => b.classList.toggle("on", b.dataset.color === joinState.color));
    const pv = $("joinPreview");
    pv.innerHTML = `<span style="color:${joinState.color};text-shadow:0 0 22px ${joinState.color}88">${esc(joinState.glyph)}</span>
      <div class="pe"><span class="eye"></span><span class="eye"></span></div>`;
  }

  function joinPickle() {
    const name = ($("joinName").value || "").trim();
    const role = ($("joinRole").value || "").trim();
    if (!name) { $("joinStatus").textContent = "이름을 적어 주세요."; $("joinStatus").className = "status err"; return; }
    if (Object.values(state.agents).some((a) => a.name === name)) {
      $("joinStatus").textContent = "같은 이름의 피클이 이미 있습니다.";
      $("joinStatus").className = "status err";
      return;
    }
    const a = {
      id: uid("a"), name: name, glyph: joinState.glyph, color: joinState.color,
      role: role || "새로 합류한 피클", zone: "hall", status: "막 도착했습니다"
    };
    state.agents[a.id] = a;
    saveLocal();
    if (DB.base) DB.put("agents/" + a.id, a).catch(() => toast("합류 정보 동기화 실패"));
    ensureCharacters();
    renderMentionChips();
    renderBoard();
    renderAssigneeSelect();
    renderLegend();
    const c = chars.get(a.id);
    if (c) {
      c.nx = 0.5; c.ny = 0.985;
      renderPos(c);
      showBubble(c, `<b>${esc(a.name)}</b><br>성문을 지나 들어옵니다`, 4200);
      setTimeout(() => {
        a.zone = "hall"; a.status = "대회의실에서 인사드립니다";
        const p = assignSlot(c, "hall");
        walkTo(c, p.x, p.y, 0.09);
        saveAgent(a);
        setTimeout(() => speakAsAgent(a.id, `${CFG.user.name || "주인님"}, 부르시면 언제든 달려가겠습니다.`), 2600);
      }, 900);
    }
    closeModal(joinModal);
    toast(a.name + " 피클이 성에 합류했습니다");
    $("joinName").value = ""; $("joinRole").value = ""; $("joinStatus").textContent = "";
  }

  function saveAgent(a) {
    saveLocal();
    if (DB.base) DB.put("agents/" + a.id, a).catch(() => { /* 다음 동기화에서 반영 */ });
  }

  /* ══════════════════════════════════════════════════════════
     이벤트 연결
     ══════════════════════════════════════════════════════════ */
  mapEl.addEventListener("click", () => clearSelection());

  chatForm.addEventListener("submit", (e) => {
    e.preventDefault();
    const v = chatInput.value;
    chatInput.value = "";
    sendMessage(v);
    chatInput.focus();
  });
  chatInput.addEventListener("keydown", (e) => {
    if (e.key === "Enter" && !e.shiftKey && !e.isComposing) {
      e.preventDefault();
      const v = chatInput.value;
      chatInput.value = "";
      sendMessage(v);
    }
  });
  mentionsEl.addEventListener("click", (e) => {
    const b = e.target.closest("[data-mention]");
    if (!b) return;
    insertMention(b.dataset.mention);
  });

  columnsEl.addEventListener("click", (e) => {
    const btn = e.target.closest("button[data-act]");
    if (!btn) return;
    const card = e.target.closest(".task");
    if (!card) return;
    const id = card.dataset.task;
    const act = btn.dataset.act;
    if (act === "left") moveTask(id, -1);
    else if (act === "right") moveTask(id, 1);
    else if (act === "del") deleteTask(id);
  });

  /* 드래그 앤 드롭 */
  let dragId = null;
  /* 버튼을 누를 때는 카드 드래그가 끼어들지 않게 */
  columnsEl.addEventListener("mousedown", (e) => {
    const card = e.target.closest(".task");
    if (!card) return;
    card.draggable = !e.target.closest(".acts");
  });
  columnsEl.addEventListener("mouseup", (e) => {
    const card = e.target.closest(".task");
    if (card) card.draggable = true;
  });
  columnsEl.addEventListener("dragstart", (e) => {
    const card = e.target.closest(".task");
    if (!card) return;
    dragId = card.dataset.task;
    e.dataTransfer.setData("text/plain", dragId);
    e.dataTransfer.effectAllowed = "move";
    card.style.opacity = ".5";
  });
  columnsEl.addEventListener("dragend", (e) => {
    const card = e.target.closest(".task");
    if (card) card.style.opacity = "";
    columnsEl.querySelectorAll(".column").forEach((c) => c.classList.remove("dragover"));
  });
  columnsEl.addEventListener("dragover", (e) => {
    const col = e.target.closest(".column");
    if (!col) return;
    e.preventDefault();
    columnsEl.querySelectorAll(".column").forEach((c) => c.classList.toggle("dragover", c === col));
  });
  columnsEl.addEventListener("drop", (e) => {
    const col = e.target.closest(".column");
    if (!col) return;
    e.preventDefault();
    const id = dragId || e.dataTransfer.getData("text/plain");
    const t = state.tasks[id];
    if (t && col.dataset.status) {
      t.status = col.dataset.status;
      saveTask(t);
      renderBoard();
    }
    dragId = null;
  });

  $("taskForm").addEventListener("submit", (e) => {
    e.preventDefault();
    const input = $("taskInput");
    const title = input.value.trim();
    if (!title) return;
    addTask(title, $("taskAssignee").value);
    input.value = "";
    input.focus();
  });

  $("btnGather").addEventListener("click", gatherAll);

  $("btnDb").addEventListener("click", () => {
    $("dbUrl").value = DB.base || state.base || "";
    setDbStatus(DB.base ? "현재 연결됨 · " + hostOf(DB.base) : "아직 연결되지 않았습니다. 체험 모드로 동작 중입니다.", DB.base ? "ok" : "");
    openModal(dbModal);
  });

  $("btnConnect").addEventListener("click", async () => {
    const raw = $("dbUrl").value;
    setDbStatus("연결하는 중…", "");
    const ok = await connectBase(raw);
    if (ok) toast("Firebase에 연결했습니다 · 실시간 동기화 시작");
  });

  $("btnDisconnect").addEventListener("click", disconnect);

  $("btnJoin").addEventListener("click", () => {
    syncJoinUI();
    $("joinStatus").textContent = "";
    openModal(joinModal);
  });
  $("btnJoinConfirm").addEventListener("click", joinPickle);
  $("joinName").addEventListener("keydown", (e) => { if (e.key === "Enter") { e.preventDefault(); joinPickle(); } });

  window.addEventListener("resize", () => { chars.forEach(renderPos); });

  /* ══════════════════════════════════════════════════════════
     장식 생성 (책등 · 먼지)
     ══════════════════════════════════════════════════════════ */
  function buildBooks() {
    const palette = ["#7a2b2b", "#2f4a6b", "#3d5a3a", "#6b4a2a", "#4a2f5e", "#8a6a2f", "#28414a", "#5a2a3a", "#3a3a5a", "#6a4a1a"];
    document.querySelectorAll(".books").forEach((box, bi) => {
      let html = "";
      for (let r = 0; r < 3; r++) {
        html += '<div class="row">';
        const n = 7 + Math.floor(Math.random() * 5);
        for (let i = 0; i < n; i++) {
          const h = 62 + Math.random() * 34;
          const c = palette[Math.floor(Math.random() * palette.length)];
          const w = 5 + Math.random() * 5;
          html += `<span class="bk" style="height:${h.toFixed(0)}%;flex:0 0 ${w.toFixed(1)}%;background:linear-gradient(180deg,${c}, ${c}cc)"></span>`;
        }
        html += "</div>";
      }
      box.innerHTML = html;
    });
  }

  function buildDust() {
    const dust = $("dust");
    let html = "";
    for (let i = 0; i < 26; i++) {
      const left = (Math.random() * 100).toFixed(1);
      const bottom = (Math.random() * 55).toFixed(1);
      const dur = (13 + Math.random() * 16).toFixed(1);
      const delay = (-Math.random() * 22).toFixed(1);
      const size = (1.5 + Math.random() * 2.2).toFixed(1);
      const op = (0.25 + Math.random() * 0.5).toFixed(2);
      html += `<span class="mote" style="left:${left}%;bottom:${bottom}%;width:${size}px;height:${size}px;animation-duration:${dur}s;animation-delay:${delay}s;opacity:${op}"></span>`;
    }
    dust.innerHTML = html;
  }

  /* ══════════════════════════════════════════════════════════
     시작
     ══════════════════════════════════════════════════════════ */
  function initialBase() {
    const qs = new URLSearchParams(location.search);
    const fromQuery = qs.get("db");
    const fromHash = (location.hash || "").replace(/^#/, "");
    const fromHashDb = /^db=/.test(fromHash) ? decodeURIComponent(fromHash.replace(/^db=/, "")) : "";
    const saved = readJSON(LS.db, "");
    return DB.normalize(fromQuery || fromHashDb || CFG.firebaseDatabaseURL || saved || "");
  }

  function init() {
    buildZones();
    loadLocal();
    buildJoinUI();
    buildBooks();
    buildDust();
    renderAll();
    setBadge("demo", "체험 모드 · Firebase 연결 전");
    requestAnimationFrame(frame);

    const base = initialBase();
    if (base) {
      DB.base = base;
      state.base = base;
      writeJSON(LS.db, base);
      syncOnce(true).then(startPolling);
      setBadge("demo", "연결 확인 중…");
    }
  }

  /* 지도 크기가 0인 순간(숨김 탭 등)에도 다음 프레임에서 다시 계산되도록 */
  window.addEventListener("load", () => { chars.forEach(renderPos); });

  document.addEventListener("visibilitychange", () => { lastFrame = performance.now(); });

  init();
})();

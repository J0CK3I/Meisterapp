const EXAMS = [PRE, EKT];
const getSet = id => EXAMS.find(x=>x.id===id) || TESTS.find(x=>x.id===id);

/* ------------------ Speicher (pro Gerät) ------------------ */
const KEY = "es1-selbsttests";
const KEY_RESET = "es1-selbsttests-reset";
function load(){ try{ const r = localStorage.getItem(KEY); return r ? JSON.parse(r) : {}; }catch(e){ return {}; } }
function loadReset(){ try{ return Number(localStorage.getItem(KEY_RESET)) || 0; }catch(e){ return 0; } }
let store = load();
let resetAt = loadReset();
function loadJ(k){ try{ const r = localStorage.getItem(k); return r ? JSON.parse(r) : {}; }catch(e){ return {}; } }
let prog = loadJ("es1-prog"), errs = loadJ("es1-errs");
function mergeTs(a, b){ const out = Object.assign({}, a || {}); Object.entries(b || {}).forEach(([k,v])=>{ if(v && (!out[k] || (v.at || 0) > (out[k].at || 0))) out[k] = v; }); return out; }
const activeProg = id => prog[id] && !prog[id].cleared && prog[id].ids && prog[id].ids.length ? prog[id] : null;
const openErrs = id => errs[id] && errs[id].ids && errs[id].ids.length ? errs[id].ids : [];
let currentView = "home";
let syncState = "pending";
let remoteRef = null, writing = false, pendingWrite = false, pushTimer = null;

function saveLocal(){
  try{ localStorage.setItem(KEY, JSON.stringify(store)); localStorage.setItem(KEY_RESET, String(resetAt)); localStorage.setItem("es1-prog", JSON.stringify(prog)); localStorage.setItem("es1-errs", JSON.stringify(errs)); }catch(e){}
}
function save(){
  saveLocal();
  if(remoteRef){ clearTimeout(pushTimer); pushTimer = setTimeout(pushRemote, 600); }
}
const HISTORY_MAX = 50;
/* ------------------ Intervall-Wiederholung ------------------ */
const DAY = 86400000;
const INTERVALS = [7, 14, 28, 56];
const REVIEW_PAUSED = true; // Wiederholungen pausiert (Ole, 19.10.2026). Ergebnisse bleiben gespeichert.
const REVIEW_RULE = "ab 80 %: Wiederholung nach 7 Tagen, danach 14, 28 und 56 Tage · unter 80 % ist eine Lücke: Thema wiederholen oder im Chat Material anfordern, Test nach 2 Tagen nochmal · in Präsenzphasen Pause";
function dayStart(t){ const d = new Date(t); d.setHours(0,0,0,0); return d.getTime(); }
const PRAESENZ = [["2026-11-23","2026-12-11"],["2027-03-01","2027-03-21"],["2027-06-14","2027-07-04"],["2027-11-08","2027-11-28"]];
function dateOf(s){ const [y,m,d] = s.split("-").map(Number); return new Date(y, m-1, d).getTime(); }
function praesenzAt(t){ const d = dayStart(t); return PRAESENZ.find(([a,b])=>d >= dateOf(a) && d <= dateOf(b)) || null; }
function shiftDue(due){ const p = praesenzAt(due); return p ? dayStart(dateOf(p[1]) + DAY + 7200000) : due; }
function dailyHist(r){
  const byDay = {};
  historyOf(r).forEach(h=>{ const k = dayStart(h.date || 0); if(!byDay[k] || (h.date || 0) > (byDay[k].date || 0)) byDay[k] = h; });
  return Object.values(byDay).filter(h=>h.total).sort((a,b)=>a.date - b.date);
}
function reviewInfo(n){
  const r = store[n.id]; if(!r) return null;
  const days = dailyHist(r); if(!days.length) return null;
  const last = days[days.length-1], p = hp(last);
  let streak = 0; for(let i = days.length-1; i >= 0 && hp(days[i]) >= 80; i--) streak++;
  const interval = p < 80 ? 2 : INTERVALS[Math.min(Math.max(streak, 1), INTERVALS.length) - 1];
  const due = shiftDue(dayStart(dayStart(last.date) + interval*DAY + 7200000));
  const overdue = Math.round((dayStart(Date.now()) - dayStart(due)) / DAY);
  return { n, p, streak, interval, due, overdue, last: last.date, mins: Math.max(3, Math.round(n.qs.length * 0.6)) };
}
function dueList(){ return TESTS.filter(n=>n.src!=="mix").map(reviewInfo).filter(x=>x && x.overdue >= 0).sort((a,b)=>(a.p - b.p) || (b.overdue - a.overdue)); }
function upcomingList(){ return TESTS.filter(n=>n.src!=="mix").map(reviewInfo).filter(x=>x && x.overdue < 0).sort((a,b)=>a.due - b.due); }
function todayPick(list, budget){
  const pick = [], used = new Set(); let sum = 0;
  list.forEach(x=>{ if(!used.has(x.n.fach) && (!pick.length || sum + x.mins <= budget)){ pick.push(x); used.add(x.n.fach); sum += x.mins; } });
  list.forEach(x=>{ if(!pick.includes(x) && sum + x.mins <= budget){ pick.push(x); sum += x.mins; } });
  return pick.sort((a,b)=>list.indexOf(a) - list.indexOf(b));
}
const NEW_ORDER = ["einheiten","brueche","umstellen","luecken","spaltlampe","beleuchtung","inspektion","hh-ast","em-strahlung","em-wahrnehmung","topometrie","fv-screening","reflexion","ppp","gauss","linse","rdhsa","ba-strecken","nullhaupt","netzhaut","neurophys","bwl-grundlagen","bild-schnitt"];
function nextNew(){
  const ids = NEW_ORDER.concat(TESTS.map(n=>n.id).filter(id=>!NEW_ORDER.includes(id)));
  const id = ids.find(id=>getSet(id) && !store[id]);
  if(!id) return null;
  const n = getSet(id);
  return { n, mins: Math.max(3, Math.round(n.qs.length * 0.6)) };
}
const fmtDay = t => new Date(t).toLocaleDateString("de-DE",{weekday:"short", day:"2-digit", month:"2-digit"});
function agoText(t){ const d = Math.round((dayStart(Date.now()) - dayStart(t)) / DAY); return d <= 0 ? "heute" : d === 1 ? "gestern" : `vor ${d} Tagen`; }
function reviewBlock(){
  if(REVIEW_PAUSED) return "";
  const due = dueList(), next = upcomingList();
  const pz = praesenzAt(Date.now());
  if(pz){
    const after = dayStart(dateOf(pz[1]) + DAY + 7200000);
    const first = next.filter(x=>x.due <= after);
    return `<div class="rec" style="margin-top:0"><strong>Präsenzphase bis ${fmtDay(dateOf(pz[1]))}: Lernpause</strong>
      <p class="small" style="margin:4px 0 0">Was in dieser Zeit fällig wäre, rutscht auf den ersten Tag danach (${fmtDay(after)}).${first.length ? ` Dann sind ${first.length} Tests dran, zuerst: ${first.slice(0,3).map(x=>esc(x.n.name)).join(", ")}.` : ""}</p></div>`;
  }
  const fresh = null;
  if(!due.length && !next.length && !fresh) return "";
  const pick = todayPick(due, 30), rest = due.filter(x=>!pick.includes(x));
  const used = pick.reduce((s,x)=>s + x.mins, 0);
  const newRow = f => `<button class="item" data-go="${f.n.id}"><span class="t"><span class="name">${esc(f.n.name)}</span><span class="meta">neu · ${esc(f.n.fach)} · ca. ${f.mins} Min.</span></span><span class="badge b-open">neu</span></button>`;
  const row = x => `<button class="item" data-go="${x.n.id}"><span class="t"><span class="name">${esc(x.n.name)}</span><span class="meta">zuletzt ${agoText(x.last)} · ca. ${x.mins} Min.${x.overdue > 0 ? ` · seit ${x.overdue} ${x.overdue === 1 ? "Tag" : "Tagen"} fällig` : ""}${x.p < 80 ? " · Lücke: erst Thema wiederholen" : ""}</span></span><span class="badge b-${level(x.p)}">${x.p} %</span></button>`;
  let body;
  if(due.length){
    body = `<p class="small" style="margin:4px 0 10px">Für heute, ca. 30 Minuten, die schwächsten zuerst und aus verschiedenen Fächern gemischt:</p>${pick.map(row).join("")}`;
    if(fresh && 30 - used >= fresh.mins) body += `<p class="small" style="margin:6px 0 8px">Noch Zeit übrig? Dann ein neuer Test:</p>${newRow(fresh)}`;
    if(rest.length) body += `<p class="small" style="margin:6px 0 0">Außerdem fällig (${rest.length}): ${rest.map(x=>esc(x.n.name)).join(", ")}. Gut für deinen freien Tag.</p>`;
  } else {
    body = fresh ? `<p class="small" style="margin:4px 0 8px">Heute ist nichts fällig. Neu dran:</p>${newRow(fresh)}` : `<p class="small" style="margin:4px 0 0">Heute ist nichts fällig.</p>`;
  }
  if(next.length) body += `<p class="small" style="margin:10px 0 0">Als Nächstes: ${next.slice(0,3).map(x=>`${esc(x.n.name)} (${fmtDay(x.due)})`).join(", ")}</p>`;
  return `<div class="rec" style="margin-top:0"><strong>Heute fällig${due.length ? ` · ${due.length}` : ""}</strong>${body}
    <p class="small" style="margin:10px 0 0">Intervall: ${REVIEW_RULE}.</p></div>`;
}
function metaInfo(){
  const names = {}, qn = {};
  TESTS.forEach(n=>{ names[n.id] = n.name; qn[n.id] = n.qs.length; });
  return { bank: BANK_VERSION, updated: Date.now(), rule: REVIEW_RULE, intervals: INTERVALS, names, questions: qn };
}
function historyOf(r){
  if(!r) return [];
  if(Array.isArray(r.history) && r.history.length) return r.history;
  return r.date ? [{ date: r.date, score: r.score, total: r.total, wrong: r.wrong || [], unknown: r.unknown }] : [];
}
function mergeStores(a, b, cutoff){
  const out = {};
  [a, b].forEach(src=>{
    Object.keys(src || {}).forEach(k=>{
      const v = src[k];
      if(!v) return;
      const hist = historyOf(v).filter(h=>(h.date || 0) >= cutoff);
      if(!hist.length) return;
      const cur = out[k];
      const base = !cur || (v.date || 0) > (cur.date || 0) ? v : cur;
      const byDate = {};
      historyOf(cur).concat(hist).forEach(h=>{ if((h.date || 0) >= cutoff) byDate[h.date] = h; });
      const merged = Object.values(byDate).sort((x,y)=>x.date - y.date).slice(-HISTORY_MAX);
      out[k] = Object.assign({}, base, { history: merged, attempts: Math.max(base.attempts || 0, (cur && cur.attempts) || 0, merged.length) });
    });
  });
  return out;
}
function addAttempt(prev, entry, extra){
  const hist = historyOf(prev).concat([entry]).slice(-HISTORY_MAX);
  return Object.assign({}, extra, { score: entry.score, total: entry.total, wrong: entry.wrong, date: entry.date,
    attempts: (prev ? (prev.attempts || historyOf(prev).length) : 0) + 1, history: hist });
}
function fmtDate(t){
  const d = new Date(t);
  return d.toLocaleDateString("de-DE",{day:"2-digit",month:"2-digit"}) + ", " + d.toLocaleTimeString("de-DE",{hour:"2-digit",minute:"2-digit"});
}
const hp = h => Math.round(h.score / h.total * 100);
function bestOf(r){ return Math.max.apply(null, historyOf(r).map(hp)); }
function historyHtml(r){
  const hist = historyOf(r).slice().reverse();
  if(!hist.length) return "";
  return `<h2>Dein Verlauf</h2><div class="hist">${hist.map((h,i)=>{
    const p = hp(h), older = hist[i+1];
    const diff = older ? p - hp(older) : null;
    const trend = diff === null ? "" : diff > 0 ? `<span class="b-good">▲ ${diff}</span>` : diff < 0 ? `<span class="b-bad">▼ ${-diff}</span>` : `<span class="small">±0</span>`;
    return `<div class="hrow"><span class="hdate">${fmtDate(h.date)}</span>
      <span class="hbar"><i style="width:${p}%;background:var(--${level(p)})"></i></span>
      <span class="hpct b-${level(p)}">${p} %</span><span class="htrend">${trend}</span></div>`;
  }).join("")}</div>`;
}
async function pushRemote(retried){
  if(!remoteRef) return;
  if(writing){ pendingWrite = true; return; }
  writing = true;
  try{
    await remoteRef.set({ v: 1, resetAt, store: JSON.parse(JSON.stringify(store)), meta: metaInfo(), prog: JSON.parse(JSON.stringify(prog)), errs: JSON.parse(JSON.stringify(errs)) });
    syncState = "ok";
  }catch(e){
    if(e && e.code === "unavailable" && !retried){
      writing = false;
      setTimeout(()=>pushRemote(true), 800 + Math.random()*1200);
      return;
    }
    syncState = "local";
    if(e && (e.code === "invalid_argument" || e.code === "not_granted" || e.code === "revoked")) remoteRef = null;
  }
  writing = false;
  if(currentView === "home") updateSyncNote();
  if(pendingWrite){ pendingWrite = false; pushRemote(); }
}
function syncText(){
  if(syncState === "ok") return "Ergebnisse werden in deinem Claude-Konto gespeichert und bleiben nach einem Neustart erhalten.";
  if(syncState === "pending") return "Verbinde mit deinem Konto …";
  return "Ergebnisse werden nur auf diesem Gerät gespeichert.";
}
function updateSyncNote(){ const el = document.getElementById("syncnote"); if(el) el.textContent = syncText(); }
async function initSync(){
  try{
    if(!window.claude || typeof window.claude.use !== "function"){ syncState = "local"; updateSyncNote(); return; }
    const [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
    const uid = user && typeof user.id === "function" ? await user.id() : null;
    if(!db || !uid){ syncState = "local"; updateSyncNote(); return; }
    const ref = db.doc("data/users/" + uid + "/es1");
    const snap = await ref.get();
    const remote = snap.exists ? (snap.data() || {}) : {};
    const remoteReset = Number(remote.resetAt) || 0;
    resetAt = Math.max(resetAt, remoteReset);
    const merged = mergeStores(remote.store || {}, store, resetAt);
    const mProg = mergeTs(remote.prog, prog), mErrs = mergeTs(remote.errs, errs);
    const changed = JSON.stringify(merged) !== JSON.stringify(remote.store || {}) || remoteReset !== resetAt || !snap.exists || !remote.meta || remote.meta.bank !== BANK_VERSION
      || JSON.stringify(mProg) !== JSON.stringify(remote.prog || {}) || JSON.stringify(mErrs) !== JSON.stringify(remote.errs || {});
    store = merged; prog = mProg; errs = mErrs;
    saveLocal();
    remoteRef = ref;
    syncState = "ok";
    if(changed) await pushRemote();
    if(currentView === "home") home();
  }catch(e){
    syncState = "local";
    updateSyncNote();
  }
}

/* ------------------ Helfer ------------------ */
const $ = s => document.querySelector(s);
const app = $("#app");
const esc = s => String(s).replace(/[&<>"]/g, c => ({"&":"&amp;","<":"&lt;",">":"&gt;",'"':"&quot;"}[c]));
function shuffle(a){ a = a.slice(); for(let i=a.length-1;i>0;i--){ const j=Math.floor(Math.random()*(i+1)); [a[i],a[j]]=[a[j],a[i]]; } return a; }
const pct = r => Math.round(r.score / r.total * 100);
function level(p){ return p>=80 ? "good" : p>=60 ? "mid" : "bad"; }
function colorOf(n){ const r = store[n.id]; if(!r) return "var(--ring-open)"; return ({good:"var(--good)",mid:"var(--mid)",bad:"var(--bad)"})[level(pct(r))]; }
function recText(p){
  if(p>=80) return "Sitzt. Weiter zum nächsten Thema.";
  if(p>=60) return "Grundlagen sind da. Schau dir die falsch beantworteten Punkte im Lernzettel oder Lernbegleiter nochmal an.";
  return "Lies das Thema nochmal durch und mach den Test danach erneut.";
}
function landolt(gapIndex, color){
  const angle = [0,45,90,135,180,225,270,315][gapIndex % 8];
  return `<svg viewBox="0 0 40 40" aria-hidden="true"><g transform="rotate(${angle} 20 20)">
    <path d="M34.1 25.13 A15 15 0 1 1 34.1 14.87" fill="none" stroke="${color}" stroke-width="6"/></g></svg>`;
}

/* ------------------ Übersicht ------------------ */
const EXAM_INFO = {
  pre: { intro: "Zeigt dir vor dem Start, wo du stehst. Wenn du etwas nicht weißt, tipp auf „Weiß ich nicht“ statt zu raten, dann wird die Auswertung genauer.", sub: "Fragen aus allen ES1-Fächern · ca. 20 Minuten" },
  ek: { intro: "Abschluss für alle Themen aus dem Grundkurs, von Lichtbrechung bis Grundlagen Chemie. Auch hier gilt: lieber „Weiß ich nicht“ als raten.", sub: "Fragen aus allen Fächern des Grundkurses · ca. 25 Minuten" }
};
function examBlock(x){
  const r = store[x.id], info = EXAM_INFO[x.id];
  const status = r ? `Zuletzt: ${pct(r)} % · <button class="link" data-res="${x.id}" style="padding:0">Auswertung ansehen</button>` : `${x.qs.length} ${info.sub}`;
  return `<div class="rec" style="margin-top:0"><strong>${esc(x.name)}</strong>
    <p class="small" style="margin:4px 0 0">${info.intro}</p>
    <p class="small" style="margin:6px 0 0">${status}</p>
    <button class="primary" data-go="${x.id}" style="margin-top:12px">${r ? esc(x.name) + " wiederholen" : esc(x.name) + " starten"}</button></div>`;
}
/* ------------------ Kursphasen (Zeitplan) ------------------ */
const PHASES = [
  { k: "gk",  t: "Grundkurs", sub: "", chip: "Grundkurs", von: "2026-09-28", bis: "2026-10-09", when: "28.09.–09.10.2026" },
  { k: "es1", t: "ES1", sub: "Selbstlernphase 1", chip: "ES1", von: "2026-10-10", bis: "2026-11-22", when: "10.10.–22.11.2026" },
  { k: "p1",  t: "P1", sub: "Präsenzphase 1", chip: "P1", von: "2026-11-23", bis: "2026-12-11", when: "23.11.–11.12.2026" },
  { k: "es2", t: "ES2", sub: "Selbstlernphase 2 · Klausurtraining PK I", chip: "ES2 · PK I", von: "2027-01-04", bis: "2027-02-28", when: "04.01.–28.02.2027, PK I am 01.03.2027" },
  { k: "p2",  t: "P2", sub: "Präsenzphase 2", chip: "P2", von: "2027-03-01", bis: "2027-03-19", when: "01.–19.03.2027" },
  { k: "es3", t: "ES3", sub: "Selbstlernphase 3", chip: "ES3", von: "2027-03-20", bis: "2027-05-23", when: "nach P2" },
  { k: "t4",  t: "Teil IV", sub: "Vorbereitung Teil IV", chip: "Teil IV", von: "2027-05-24", bis: "2027-06-06", when: "24.05.–06.06.2027" },
  { k: "p3",  t: "P3", sub: "Präsenzphase 3", chip: "P3", von: "2027-06-14", bis: "2027-07-02", when: "14.06.–02.07.2027" },
  { k: "es4", t: "ES4", sub: "Selbstlernphase 4", chip: "ES4", von: "2027-07-03", bis: "2027-09-05", when: "nach P3" },
  { k: "t3",  t: "Teil III", sub: "Vorbereitung Teil III", chip: "Teil III", von: "2027-09-06", bis: "2027-10-03", when: "06.09.–03.10.2027" },
  { k: "p4",  t: "P4", sub: "Präsenzphase 4", chip: "P4", von: "2027-11-08", bis: "2027-11-26", when: "08.–26.11.2027" },
  { k: "es5", t: "ES5", sub: "Selbstlernphase 5", chip: "ES5", von: "2027-11-27", bis: "2028-06-30", when: "nach P4" }
];
const PH = {}; PHASES.forEach((p, i)=>{ PH[p.k] = Object.assign({ i }, p); });
const phaseName = k => { const p = PH[k]; return !p ? k : p.sub ? `${p.t} · ${p.sub}` : p.t; };
const phaseRank = k => PH[k] ? PH[k].i : 99;
function phaseNow(t){
  const d = new Date(t || Date.now());
  const s = d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0");
  return { cur: PHASES.find(p=>p.von <= s && s <= p.bis) || null, next: PHASES.find(p=>p.von > s) || null };
}
function areaOf(n){ return n.mix ? "mix" : (n.ph || "es1"); }
const testPhases = ()=>PHASES.filter(p=>TESTS.some(n=>!n.mix && areaOf(n) === p.k));
function defaultArea(){
  const ks = testPhases().map(p=>p.k), now = phaseNow();
  if(now.cur && ks.includes(now.cur.k)) return now.cur.k;
  const past = testPhases().filter(p=>p.von <= new Date().toISOString().slice(0, 10));
  return past.length ? past[past.length - 1].k : (ks[0] || "mix");
}
let area = (()=>{ try{ const a = localStorage.getItem("es1-area"); if(a === "mix" || testPhases().some(p=>p.k === a)) return a; }catch(e){} return defaultArea(); })();
function saveArea(){ try{ localStorage.setItem("es1-area", area); }catch(e){} }
const MIX_SIZE = 20;
const MIX_GROUPS = [
  { f: n=>areaOf(n) === "es1", prefix: "mix-", grp: "Stoff aus ES1", tag: "ES1", from: "Tests" },
  { f: n=>areaOf(n) !== "es1", prefix: "mix-v-", grp: "Stoff aus Grundkurs und Präsenzphasen", tag: "Grundkurs & Präsenz", from: "Tests" }
];
const FACH_SHORT = { "Allgemeine Optik": "Allg. Optik", "Augenglasbestimmung": "AGB", "Brillenanpassung": "Anpassung", "Mathematik": "Mathe", "Brillenlehre": "Brillen­lehre", "Medizinische Terminologie": "Termino­logie", "Physiologische Optik": "Phys. Optik", "Kontaktlinsenlehre": "KL-Lehre", "Fachliche Vorschriften": "Vor­schriften" };
const ringLabel = n => n.mix || /^Klausurtraining/.test(n.name) ? (FACH_SHORT[n.fach] || n.fach) : n.name.split(" ")[0];
(function buildMix(){
  MIX_GROUPS.forEach((g, gi)=>{
    const src = TESTS.filter(n=>!n.mix && g.f(n) && !/^Wiederholung/.test(n.fach));
    [...new Set(src.map(n=>n.fach))].forEach((f,i)=>{
      const parts = src.filter(n=>n.fach === f);
      if(parts.length < 2) return;
      const pool = [];
      parts.forEach(p=>p.qs.forEach(q=>pool.push(q)));
      TESTS.push({ id: g.prefix + f.toLowerCase().replace(/ä/g,"ae").replace(/ö/g,"oe").replace(/ü/g,"ue").replace(/[^a-z0-9]+/g,"-"), fach: f, name: `Fachtest ${f} · ${g.tag}`, gap: (i * 3 + gi * 5) % 8, src: "mix", grp: g.grp, from: g.from, mix: parts.map(p=>p.id), qs: pool });
    });
  });
})();
function mixSample(n){
  const parts = n.mix.map(id=>shuffle(getSet(id).qs));
  const want = n.qs.length, out = [];
  for(let k = 0; out.length < want; k++){ const p = parts[k % parts.length]; if(p.length) out.push(p.shift()); }
  return shuffle(out);
}
function home(){
  currentView = "home"; backTo = null;
  setTab("tests");
  const list = TESTS.filter(n=>areaOf(n) === area);
  const groupOf = n => area === "mix" ? n.grp : n.fach;
  const fächer = [...new Set(list.map(groupOf))];
  const ringsHtml = arr => `<div class="rings">${arr.map(n=>`<button class="ring" data-go="${n.id}" aria-label="${esc(n.name)} öffnen">${landolt(n.gap,colorOf(n))}<span>${esc(ringLabel(n))}</span></button>`).join("")}</div>`;
  const done = list.filter(n=>store[n.id]).length;
  const cnt = a => TESTS.filter(n=>areaOf(n) === a).length, nowK = (phaseNow().cur || {}).k;
  app.innerHTML = `
    <h1>Tests</h1>
    <p class="lead">Neue Tests kommen mit den App-Updates automatisch dazu.${REVIEW_PAUSED ? "" : " Wiederholungen aus beiden Bereichen findest du unter „Heute fällig“."}</p>
    ${reviewBlock()}
    <div class="chipsel" role="group" aria-label="Zeitraum wählen" style="margin:18px 0 8px">
      ${testPhases().map(p=>`<button data-area="${p.k}" aria-pressed="${area === p.k}">${esc(p.chip)} <span class="n">(${cnt(p.k)})</span>${nowK === p.k ? " · jetzt" : ""}</button>`).join("")}
      <button data-area="mix" aria-pressed="${area === "mix"}">Fachtests <span class="n">(${cnt("mix")})</span></button>
    </div>
    <p class="small" style="margin:0 0 12px">${area === "mix" ? "Ein Test pro Fach mit allen Fragen, getrennt nach ES1 und Grundkurs &amp; Präsenzphasen. Du kannst jederzeit pausieren und später weitermachen, auch auf einem anderen Gerät. Am Ende Ergebnis kopieren und die Fehler wiederholen" : `<b>${esc(phaseName(area))}</b> · ${esc(PH[area].when)}`} · ${done} von ${list.length} gemacht</p>
    ${typeof hintHtml === "function" ? hintHtml("tests") : ""}
    ${area === "gk" ? EXAMS.map(examBlock).join("") : ""}
    ${typeof simBlock === "function" && list.some(n=>/^pk1-/.test(n.id)) ? simBlock() : ""}
    <div class="chart">
      ${area === "mix" ? fächer.map(g=>`<p class="small" style="margin:0 0 2px">${esc(g)}</p>${ringsHtml(list.filter(n=>n.grp === g))}`).join("") : ringsHtml(list)}
      <div class="legend"><span style="--c:var(--good)">ab 80 %</span><span style="--c:var(--mid)">60–79 %</span><span style="--c:var(--bad)">unter 60 %</span><span style="--c:var(--ring-open)">offen</span></div>
    </div>
    ${fächer.map(f=>`<section class="subject"><h2>${esc(f)}</h2>
      ${list.filter(n=>groupOf(n)===f).map(n=>{
        const r = store[n.id];
        const badge = r ? `<span class="badge b-${level(pct(r))}">${pct(r)} %</span>` : `<span class="badge b-open">offen</span>`;
        const ri = REVIEW_PAUSED ? null : reviewInfo(n);
        const rv = ri ? (ri.overdue >= 0 ? " · Wiederholung fällig" : ` · nächste Wiederholung ${fmtDay(ri.due)}`) : "";
        const ap = activeProg(n.id), oe = openErrs(n.id).length;
        const qtxt = (n.mix ? `${n.qs.length} Fragen aus ${n.mix.length} ${n.from}` : `${n.qs.length} Fragen`)
          + (ap ? ` · pausiert bei Frage ${Math.min(ap.i + 1, ap.ids.length)} von ${ap.ids.length}${ap.mode === "err" ? " (Fehlerrunde)" : ""}` : "")
          + (oe ? ` · ${oe} ${oe === 1 ? "Fehler" : "Fehler"} offen` : "");
        const meta = r ? `${qtxt} · ${r.attempts}× gemacht${historyOf(r).length > 1 ? ` · bestes ${bestOf(r)} %` : ""}${rv}` : qtxt;
        return `<button class="item" data-go="${n.id}"><span class="t"><span class="name">${esc(n.mix ? n.fach : n.name)}</span><span class="meta">${meta}</span></span>${badge}</button>`;
      }).join("")}</section>`).join("")}
    <h2>Ergebnis kopieren</h2>
    <p>Kopier den Text, z. B. in einen KI-Chat. Dort bekommst du neue Fragen zu deinen Schwachstellen oder Tipps, welche Themen du wiederholen solltest.</p>
    <button class="secondary" id="allhist" style="margin-bottom:12px">Verlauf aller Tests ansehen</button>
    <textarea id="exp" readonly>${esc(exportText())}</textarea>
    <button class="primary" id="copy">Ergebnis kopieren</button>
    <div class="toast" id="toast" role="status"></div>
    <button class="secondary" id="reset">Alle Ergebnisse löschen</button>
    <p class="small" style="margin-top:14px">Fragenkatalog ${BANK_VERSION}. <span id="syncnote">${syncText()}</span></p>`;
  app.querySelectorAll("[data-go]").forEach(b=>b.onclick=()=>start(b.dataset.go));
  app.querySelectorAll("[data-area]").forEach(b=>b.onclick=()=>{ area = b.dataset.area; saveArea(); home(); });
  $("#copy").onclick = copyExport;
  $("#allhist").onclick = allHistory;
  app.querySelectorAll("[data-res]").forEach(b=>b.onclick=()=>preResult(getSet(b.dataset.res), store[b.dataset.res]));
  armed($("#reset"), "Wirklich alle Testergebnisse löschen? Nochmal tippen", ()=>{ store = {}; prog = {}; errs = {}; resetAt = Date.now(); save(); home(); });
  if($("#simgo")) $("#simgo").onclick = ()=>openTab("klausuren");
  if(typeof bindHints === "function") bindHints();
  window.scrollTo(0,0);
}

function exportText(){
  const lines = [`ES1-Selbsttest Ergebnis (${BANK_VERSION}, ${new Date().toLocaleDateString("de-DE")})`];
  const dueNow = dueList();
  if(!REVIEW_PAUSED) lines.push(`Heute fällig: ${dueNow.length ? dueNow.map(x=>x.n.name).join(", ") : "nichts"}`);
  lines.push("");
  let any = false;
  EXAMS.forEach(X=>{
  const pr = store[X.id];
  if(pr){ any = true;
    lines.push(`${X.name}: ${pr.score}/${pr.total} (${pct(pr)} %), davon ${(pr.unknown||[]).length}× „Weiß ich nicht“`);
    if(historyOf(pr).length > 1) lines.push(`   Verlauf: ${historyOf(pr).map(h=>hp(h)+" %").join(" → ")}`);
    Object.entries(pr.byFach).forEach(([f,v])=>lines.push(`   ${f}: ${v.s}/${v.t}`));
    pr.wrong.forEach(id=>{ const q = X.qs.find(x=>x.id===id); if(q) lines.push(`   ${(pr.unknown||[]).includes(id)?"unbekannt":"falsch"}: [${id}] ${q.q}`); });
    lines.push("");
  }
  });
  TESTS.forEach(n=>{
    const r = store[n.id];
    if(!r){ if(!n.mix) lines.push(`- ${n.name}: noch nicht gemacht`); return; }
    any = true;
    lines.push(`- ${n.name}: ${r.score}/${r.total} (${pct(r)} %), ${r.attempts}× gemacht`);
    if(historyOf(r).length > 1) lines.push(`   Verlauf: ${historyOf(r).map(h=>hp(h)+" %").join(" → ")}`);
    r.wrong.forEach(id=>{ const q = n.qs.find(x=>x.id===id); if(q) lines.push(`   falsch: [${id}] ${q.ex || q.q}`); });
  });
  if(!any) lines.push("(Noch keine Tests gemacht.)");
  lines.push("", "Bitte erstelle neue Fragen zu meinen Fehlern bzw. sag mir, welche Themen ich wiederholen soll.");
  return lines.join("\n");
}
function copyExport(){
  const ta = $("#exp"), t = $("#toast");
  const done = ()=>{ t.textContent = "Kopiert. Jetzt einfügen, wo du ihn brauchst."; };
  if(navigator.clipboard && navigator.clipboard.writeText){
    navigator.clipboard.writeText(ta.value).then(done).catch(()=>{ ta.select(); try{ document.execCommand("copy"); done(); }catch(e){ t.textContent = "Kopieren ging nicht. Text markieren und manuell kopieren."; } });
  } else { ta.select(); try{ document.execCommand("copy"); done(); }catch(e){ t.textContent = "Text markieren und manuell kopieren."; } }
}

/* ------------------ Quiz ------------------ */
let run = null;
/* Wohin „Übersicht“ und „Pause“ führen: Tests-Liste oder Bereich Klausuren */
let backTo = null;
const toList = ()=>(backTo || home)();
const qById = id => { for(const n of TESTS){ const q = n.qs.find(x=>x.id === id); if(q) return q; } return null; };
function saveProg(i){
  if(!run || run.n.pre) return;
  prog[run.n.id] = { at: Date.now(), mode: run.mode, ids: run.qs.map(q=>q.id), i, score: run.score, wrong: run.wrong.slice(), unknown: run.unknown.slice() };
  save();
}
function clearProg(id){ prog[id] = { at: Date.now(), cleared: true }; }
/* Zusammenhängende Teilaufgaben (Feld g) bleiben beim Mischen zusammen und in ihrer Reihenfolge */
function qUnits(qs){ const out = [], at = {}; qs.forEach(q=>{ if(q.g && at[q.g] != null) out[at[q.g]].push(q); else { if(q.g) at[q.g] = out.length; out.push([q]); } }); return out; }
const unitShuffle = qs => shuffle(qUnits(qs)).flat();
function beginRun(n, mode, ids){
  const qs = mode === "err" ? ids.map(qById).filter(Boolean) : n.mix ? mixSample(n) : unitShuffle(n.qs);
  run = { n, mode, qs, i: 0, score: 0, wrong: [], unknown: [] };
  saveProg(0); question();
}
function resumeRun(n){
  const p = activeProg(n.id);
  const qs = p.ids.map(qById).filter(Boolean);
  const keep = id => qs.some(q=>q.id === id);
  run = { n, mode: p.mode || "all", qs, i: Math.min(p.i, qs.length), score: p.score || 0, wrong: (p.wrong || []).filter(keep), unknown: (p.unknown || []).filter(keep) };
  run.i >= run.qs.length ? result() : question();
}
function start(id){
  const n = getSet(id);
  if(n.pre){ run = { n, qs: n.qs.slice(), i: 0, score: 0, wrong: [], unknown: [] }; question(); return; }
  const ap = activeProg(id), oe = openErrs(id);
  if(!ap && !oe.length){ beginRun(n, "all"); return; }
  currentView = "start";
  const r = store[n.id];
  app.innerHTML = `
    <div class="top"><button class="link" id="back">‹ Übersicht</button></div>
    <div class="qtitle">${esc(n.name)}</div>
    <p>${n.qs.length} Fragen${r ? ` · zuletzt ${pct(r)} % (${r.score} von ${r.total})` : ""}</p>
    ${ap ? `<button class="primary" id="resume">Weitermachen: Frage ${Math.min(ap.i + 1, ap.ids.length)} von ${ap.ids.length}${ap.mode === "err" ? " (Fehlerrunde)" : ""}</button>` : ""}
    ${oe.length ? `<button class="${ap ? "secondary" : "primary"}" id="errs">Nur die Fehler wiederholen (${oe.length})</button>` : ""}
    <button class="secondary" id="fresh">Alle Fragen von vorn</button>
    ${ap ? `<p class="small">„Von vorn“ oder „Fehler wiederholen“ ersetzt den pausierten Durchgang.</p>` : ""}`;
  $("#back").onclick = toList;
  if(ap) $("#resume").onclick = ()=>resumeRun(n);
  if(oe.length) $("#errs").onclick = ()=>beginRun(n, "err", oe);
  $("#fresh").onclick = ()=>beginRun(n, "all");
  window.scrollTo(0,0);
}
function rightAnswer(q){ return q.type === "mc" ? q.o[q.a] : q.type === "label" ? q.show : q.type === "open" ? q.kp.join(" · ") : q.ans.toLocaleString("de-DE",{maximumFractionDigits:3}) + (q.unit ? " " + q.unit : ""); }
/* Antwort als HTML: offene Fragen als Liste der Lösungspunkte */
function answerHtml(q){ return q.type === "open" ? `<ul class="kplist">${q.kp.map(k=>`<li>${esc(k)}</li>`).join("")}</ul>` : esc(rightAnswer(q)); }
/* Offene Frage gilt als richtig, wenn mindestens drei Viertel der Lösungspunkte da sind */
const OPEN_OK = 0.75;
function numOk(q, value){
  const raw = String(value).trim().replace(/\s/g,"");
  const cands = [parseFloat(raw.replace(",", ".")), parseFloat(raw.replace(/\./g,"").replace(",", "."))].filter(x=>!isNaN(x));
  return cands.length ? cands.some(v=>Math.abs(v - q.ans) <= q.tol) : null;
}
function testExport(n, score, total, wrong, mode){
  const lines = [`${mode === "err" ? "Fehlerrunde " : ""}${n.name} (${new Date().toLocaleDateString("de-DE")}): ${score}/${total} richtig (${Math.round(score/total*100)} %)`];
  if(wrong.length){ lines.push("", "Falsch beantwortet:"); wrong.forEach(id=>{ const q = qById(id); if(q) lines.push(`- ${q.type === "label" && FIGS[q.fig] ? `Bild „${FIGS[q.fig].cap}“: ${q.q}` : q.q}\n  Richtig: ${rightAnswer(q)}`); }); }
  lines.push("", "Bitte erklär mir die Fehler und gib mir Material dazu.");
  return lines.join("\n");
}
function normLabel(t){
  return String(t).toLowerCase().replace(/ä/g,"ae").replace(/ö/g,"oe").replace(/ü/g,"ue").replace(/ß/g,"ss")
    .replace(/\(.*?\)/g,"").replace(/^\s*(der|die|das|den)\s+/,"").replace(/[^a-z0-9]/g,"");
}
function lev(a,b){
  const m=a.length,n=b.length; if(!m) return n; if(!n) return m;
  let prev=Array.from({length:n+1},(_,j)=>j);
  for(let i=1;i<=m;i++){ const cur=[i]; for(let j=1;j<=n;j++){ cur[j]=Math.min(prev[j]+1,cur[j-1]+1,prev[j-1]+(a[i-1]===b[j-1]?0:1)); } prev=cur; }
  return prev[n];
}
let LABEL_INDEX=null;
function labelIndex(){
  if(LABEL_INDEX) return LABEL_INDEX;
  const map={};
  TESTS.forEach(n=>n.qs.forEach(q=>{ if(q.type==="label"){ const k=q.show; map[k]=map[k]||new Set(); q.ans.forEach(a=>map[k].add(normLabel(a))); } }));
  LABEL_INDEX=Object.entries(map).map(([show,set])=>({show,syn:[...set]}));
  return LABEL_INDEX;
}
function matchLabel(input,q){
  const x=normLabel(input); if(!x) return null;
  const own=new Set(q.ans.map(normLabel));
  let best=null;
  labelIndex().forEach(s=>{
    s.syn.forEach(y=>{
      const tol=y.length>=9?2:(y.length>=6?1:0);
      let d=lev(x,y); if(y.length>=6 && x.includes(y)) d=0;
      if(d<=tol){ const mine=s.syn.some(z=>own.has(z)); if(!best || d<best.d || (d===best.d && mine)) best={d,mine,show:s.show}; }
    });
  });
  return best ? {ok: best.mine, show: best.show} : {ok: false, show: null};
}
function shortName(show){ return show.split(",")[0].trim(); }
function tagSvg(x, y, text, color){
  const w = Math.min(340, text.length * 6.6 + 14), h = 20;
  let ty = y > 46 ? y - 34 : y + 16;
  let tx = Math.max(4, Math.min(356 - w, x - w/2));
  return `<g><rect x="${tx}" y="${ty}" width="${w}" height="${h}" rx="6" fill="${color}" stroke="#FFFFFF" stroke-width="1.5"/><text x="${tx + w/2}" y="${ty + 14}" font-size="12" font-weight="700" fill="#FFFFFF" text-anchor="middle">${esc(text)}</text></g>`;
}
function markerSvg(q){
  const [x,y]=q.p;
  if(q.b){ const [bx,by]=q.b;
    return `<g class="mk"><line x1="${bx}" y1="${by}" x2="${x}" y2="${y}" stroke="#FFFFFF" stroke-width="5"/><line x1="${bx}" y1="${by}" x2="${x}" y2="${y}" stroke="#D85A30" stroke-width="2.5"/><circle cx="${x}" cy="${y}" r="4.5" fill="#D85A30" stroke="#FFFFFF" stroke-width="2"/><circle cx="${bx}" cy="${by}" r="11" fill="#D85A30" stroke="#FFFFFF" stroke-width="2"/><text x="${bx}" y="${by+4.5}" font-size="13" font-weight="700" fill="#FFFFFF" text-anchor="middle">?</text></g>`; }
  return `<g class="mk"><circle cx="${x}" cy="${y}" r="11" fill="none" stroke="#FFFFFF" stroke-width="6"/><circle cx="${x}" cy="${y}" r="11" fill="none" stroke="#D85A30" stroke-width="3"/></g>`;
}
function question(){
  currentView = "quiz";
  const {n, qs, i} = run, q = qs[i];
  let body;
  if(q.type === "mc"){
    const order = shuffle(q.o.map((t,k)=>({t,k})));
    run.order = order; run.pick = null;
    body = `<div class="opts" role="group" aria-label="Antwortmöglichkeiten">${order.map((o,j)=>`<button class="opt" data-j="${j}" aria-pressed="false">${esc(o.t)}</button>`).join("")}${n.pre?`<button class="opt" data-j="-1" aria-pressed="false" style="color:var(--muted)">Weiß ich nicht</button>`:""}</div>`;
  } else if(q.type === "label"){
    const F = FIGS[q.fig];
    body = `<figure class="fig">${F.svg}${markerSvg(q)}</svg><figcaption>${esc(F.cap)}</figcaption></figure>
      <input id="lblin" class="txt" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="Name der Struktur" aria-label="Name der markierten Struktur">
      <p class="hint">Deutsch oder lateinisch, kleine Tippfehler sind ok.</p>
      <button class="secondary" id="idk">Lösung zeigen</button>`;
  } else if(q.type === "open"){
    body = `<textarea id="opin" class="otxt" placeholder="Deine Antwort in Stichworten, oder auf Papier schreiben" aria-label="Deine Antwort"></textarea>
      <p class="hint">${q.pts ? `${q.pts} Punkte · ` : ""}Offene Frage wie in der Klausur: erst selbst antworten, dann Lösung aufdecken und abhaken.</p>
      <div id="kpbox"></div>`;
  } else {
    body = `<label class="num"><input id="numin" inputmode="decimal" autocomplete="off" placeholder="Ergebnis" aria-label="Ergebnis in ${q.unit}"><span class="unit">${esc(q.unit)}</span></label>
      ${q.hint ? `<p class="hint">Tipp: ${esc(q.hint)}</p>` : ""}<p class="hint">Komma als Dezimalzeichen, Tausenderpunkte sind ok. Runde auf 2 Nachkommastellen.</p>
      ${n.pre?`<button class="secondary" id="idk">Weiß ich nicht</button>`:""}`;
  }
  app.innerHTML = `
    <div class="top"><button class="link" id="back">‹ Übersicht</button><span class="count">Frage ${i+1} von ${qs.length}</span></div>
    <div class="bar"><i style="width:${i/qs.length*100}%"></i></div>
    <div class="qtitle">${esc(n.pre ? n.name + " · " + q.f : (run.mode === "err" ? "Fehlerrunde · " : "") + n.name)}</div>
    <p class="q">${esc(q.q)}</p>
    ${(q.type === "num" || q.type === "open") && typeof hintHtml === "function" ? hintHtml(q.type) : ""}
    ${body}
    <div id="fbx"></div>
    <button class="primary" id="check" ${q.type==="mc"?"disabled":""}>${q.type === "open" ? "Lösung zeigen" : "Antwort prüfen"}</button>`;
  if(n.pre) armed($("#back"), "Abbrechen? Nochmal tippen", home);
  else { $("#back").textContent = "‹ Pause"; $("#back").onclick = toList; }
  if(typeof bindHints === "function") bindHints();
  if(q.type === "mc"){
    app.querySelectorAll(".opt").forEach(b=>b.onclick=()=>{
      app.querySelectorAll(".opt").forEach(x=>x.setAttribute("aria-pressed","false"));
      b.setAttribute("aria-pressed","true"); run.pick = +b.dataset.j; $("#check").disabled = false;
    });
  } else if(q.type === "open"){
    $("#check").onclick = ()=>{ revealOpen(q); $("#check").textContent = "Bewertung übernehmen"; $("#check").onclick = check; };
    window.scrollTo(0,0); return;
  } else {
    const inp = $("#numin") || $("#lblin"); inp.focus({preventScroll:true});
    inp.addEventListener("keydown", e=>{ if(e.key==="Enter") check(); });
    if($("#idk")) $("#idk").onclick = ()=>check(true);
  }
  $("#check").onclick = check;
  window.scrollTo(0,0);
}
/* Lösungspunkte einer offenen Frage zum Abhaken einblenden */
function kpHtml(q, prefix){
  return `<p class="small kphead"><b>Lösung</b> · Hake ab, was in deiner Antwort vorkam:</p>
    <div class="kps">${q.kp.map((k,j)=>`<label class="kp"><input type="checkbox" data-kp="${prefix || ""}${j}"><span>${esc(k)}</span></label>`).join("")}</div>`;
}
function revealOpen(q){
  const box = $("#kpbox"); if(!box) return;
  box.innerHTML = kpHtml(q);
  const inp = $("#opin"); if(inp) inp.readOnly = true;
}
function check(idk){
  const q = run.qs[run.i];
  let ok, right, unknown = false, openNote = "";
  if(q.type === "open"){
    const boxes = [...app.querySelectorAll(".kp input")];
    const got = boxes.filter(b=>b.checked).length;
    boxes.forEach(b=>{ b.disabled = true; if(!b.checked) b.closest(".kp").classList.add("miss"); });
    ok = got / q.kp.length >= OPEN_OK;
    unknown = !got && !String(($("#opin") || {}).value || "").trim();
    openNote = `${got} von ${q.kp.length} Lösungspunkten`;
    right = "";
  } else if(q.type === "mc"){
    if(run.pick === null) return;
    unknown = run.pick === -1;
    ok = !unknown && run.order[run.pick].k === q.a;
    app.querySelectorAll(".opt").forEach((b,j)=>{
      b.disabled = true;
      if(b.dataset.j === "-1") return;
      if(run.order[j].k === q.a) b.classList.add("ok");
      else if(j === run.pick) b.classList.add("no");
    });
    right = q.o[q.a];
  } else if(q.type === "label"){
    const inp = $("#lblin");
    let guess = null;
    if(idk === true){ unknown = true; ok = false; }
    else {
      if(!normLabel(inp.value)){ inp.focus(); return; }
      const r = matchLabel(inp.value, q);
      ok = r.ok; guess = r.show;
    }
    inp.disabled = true; if($("#idk")) $("#idk").remove();
    right = q.show;
    const F = FIGS[q.fig];
    const [mx, my] = q.b || q.p;
    let overlay = tagSvg(mx, my, (ok ? "✓ " : "") + shortName(q.show), ok ? "#2D7A4C" : "#B3261E");
    run.guessNote = "";
    if(!ok && guess && guess !== q.show){
      const other = TESTS.flatMap(n=>n.qs).find(x=>x.type==="label" && x.fig===q.fig && x.show===guess);
      if(other){
        const [gx, gy] = other.p;
        overlay = `<g><circle cx="${gx}" cy="${gy}" r="11" fill="none" stroke="#FFFFFF" stroke-width="6"/><circle cx="${gx}" cy="${gy}" r="11" fill="none" stroke="#378ADD" stroke-width="3"/></g>` + tagSvg(gx, gy, "Deine Antwort", "#185FA5") + overlay;
        run.guessNote = `Deine Antwort „${shortName(guess)}“ gibt es auch, sie ist im Bild blau markiert.`;
      } else {
        run.guessNote = `Deine Antwort „${shortName(guess)}“ ist eine andere Struktur, die in diesem Bild nicht markiert ist.`;
      }
    }
    app.querySelector(".fig").innerHTML = `${F.svg}${markerSvg(q)}${overlay}</svg><figcaption>${esc(F.cap)}</figcaption>`;
  } else {
    const inp = $("#numin");
    if(idk === true){ unknown = true; ok = false; inp.disabled = true; if($("#idk")) $("#idk").remove(); }
    else {
    const raw = String(inp.value).trim().replace(/\s/g,"");
    const cands = [parseFloat(raw.replace(",", ".")), parseFloat(raw.replace(/\./g,"").replace(",", "."))].filter(x=>!isNaN(x));
    if(!cands.length){ inp.focus(); return; }
    ok = cands.some(v=>Math.abs(v - q.ans) <= q.tol);
    inp.disabled = true;
    if($("#idk")) $("#idk").remove();
    }
    right = q.ans.toLocaleString("de-DE",{maximumFractionDigits:2}) + " " + q.unit;
  }
  if(ok) run.score++; else run.wrong.push(q.id);
  if(unknown) run.unknown.push(q.id);
  if(typeof wdhCount === "function") wdhCount(1);
  saveProg(run.i + 1);
  const note = (q.type === "label" && run.guessNote) ? `<p style="margin-bottom:6px">${esc(run.guessNote)}</p>` : "";
  const head = q.type === "open" ? (ok ? `Richtig: ${openNote}.` : `Noch nicht ganz: ${openNote}. Die Frage kommt in deine Fehlerliste.`) : (ok?"Richtig.":(unknown?"Kein Problem. Richtig ist: ":"Nicht ganz. Richtig ist: ")+esc(right));
  $("#fbx").innerHTML = `<div class="fb ${ok?"ok":"no"}" role="status"><strong>${head}</strong>${note}<p>${esc(q.e)}</p></div>`;
  if(q.type === "label"){ const fig = app.querySelector(".fig"); if(fig && fig.scrollIntoView) fig.scrollIntoView({block:"start", behavior:"smooth"}); }
  const btn = $("#check");
  btn.textContent = run.i < run.qs.length-1 ? "Nächste Frage" : "Ergebnis ansehen";
  btn.onclick = ()=>{ run.i++; run.i < run.qs.length ? question() : result(); };
  btn.focus({preventScroll:true});
}
function result(){
  currentView = "result";
  if(run.n.pre){
    const byFach = {};
    run.qs.forEach(q=>{ byFach[q.f] = byFach[q.f] || {s:0,t:0}; byFach[q.f].t++; if(!run.wrong.includes(q.id)) byFach[q.f].s++; });
    const prev = store[run.n.id];
    const entry = { date: Date.now(), score: run.score, total: run.qs.length, wrong: run.wrong, unknown: run.unknown, byFach };
    store[run.n.id] = addAttempt(prev, entry, { unknown: run.unknown, byFach });
    save(); preResult(run.n, store[run.n.id]); return;
  }
  const {n, score, qs, wrong, mode} = run;
  if(mode !== "err") store[n.id] = addAttempt(store[n.id], { date: Date.now(), score, total: qs.length, wrong }, {});
  errs[n.id] = { at: Date.now(), ids: wrong.slice() };
  if(mode === "err"){ const solved = qs.map(q=>q.id).filter(id=>!wrong.includes(id)); Object.keys(errs).forEach(k=>{ if(k !== n.id && errs[k] && errs[k].ids) errs[k].ids = errs[k].ids.filter(id=>!solved.includes(id)); }); }
  clearProg(n.id);
  save();
  const p = Math.round(score/qs.length*100), lv = level(p);
  const exp = testExport(n, score, qs.length, wrong, mode);
  app.innerHTML = `
    <div class="top"><button class="link" id="back">‹ Übersicht</button></div>
    <div class="qtitle">${mode === "err" ? "Fehlerrunde · " : ""}${esc(n.name)}</div>
    <div class="score" style="color:var(--${lv})">${p} %</div>
    <p>${score} von ${qs.length} richtig${mode === "err" ? (wrong.length ? `, ${wrong.length} noch offen` : ", alle Fehler aufgearbeitet") : ""}</p>
    ${mode !== "err" && typeof hintHtml === "function" ? hintHtml("result") : ""}
    <div class="rec"><strong>${mode === "err" ? (wrong.length ? "Diese Fragen sitzen noch nicht:" : "Stark, alle Fehler sitzen jetzt.") : recText(p)}</strong>
      ${wrong.length ? `<ul class="miss">${wrong.map(id=>{ const q=qById(id); return q ? `<li>${esc(q.ex || q.q)}</li>` : ""; }).join("")}</ul>` : ""}</div>
    ${typeof wdhTipHtml === "function" ? wdhTipHtml() : ""}
    ${wrong.length ? `<h2>Ergebnis kopieren</h2><p class="small">Kopieren, z. B. in einen KI-Chat, um dir die Fehler erklären zu lassen.</p>
    <textarea id="texp" readonly>${esc(exp)}</textarea>
    <button class="primary" id="tcopy">Ergebnis kopieren</button><div class="toast" id="ttoast" role="status"></div>
    <button class="secondary" id="errs">Nur die Fehler wiederholen (${wrong.length})</button>` : ""}
    ${mode === "err" ? "" : historyHtml(store[n.id])}
    <button class="${wrong.length ? "secondary" : "primary"}" id="again">Alle Fragen von vorn</button>
    <button class="secondary" id="home">Zur Übersicht</button>`;
  $("#back").onclick = toList; $("#home").onclick = toList; $("#again").onclick = ()=>beginRun(n, "all");
  if(typeof bindWdhTip === "function") bindWdhTip();
  if(typeof bindHints === "function") bindHints();
  if(wrong.length){
    $("#errs").onclick = ()=>beginRun(n, "err", wrong.slice());
    $("#tcopy").onclick = ()=>{ const ta = $("#texp"), t = $("#ttoast"); const ok = ()=>{ t.textContent = "Kopiert. Jetzt einfügen, wo du ihn brauchst."; };
      if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(ta.value).then(ok).catch(()=>{ ta.select(); try{ document.execCommand("copy"); ok(); }catch(e){ t.textContent = "Text markieren und manuell kopieren."; } });
      else { ta.select(); try{ document.execCommand("copy"); ok(); }catch(e){ t.textContent = "Text markieren und manuell kopieren."; } } };
  }
  window.scrollTo(0,0);
}

function allHistory(){
  currentView = "history";
  const sets = EXAMS.concat(TESTS).filter(n=>store[n.id]);
  app.innerHTML = `
    <div class="top"><button class="link" id="back">‹ Übersicht</button></div>
    <h1>Verlauf</h1>
    <p class="lead">Alle Durchgänge pro Test, von alt nach neu. Gespeichert werden bis zu ${HISTORY_MAX} Durchgänge pro Test.</p>
    ${sets.length ? sets.map(n=>{
      const hist = historyOf(store[n.id]);
      return `<div class="rec"><strong>${esc(n.name)}</strong>
        <div class="chips">${hist.map(h=>`<span class="chip b-${level(hp(h))}" title="${fmtDate(h.date)}">${hp(h)} %</span>`).join("")}</div>
        <p class="small" style="margin:6px 0 0">Zuletzt am ${fmtDate(hist[hist.length-1].date)}</p></div>`;
    }).join("") : `<p>Noch keine Tests gemacht.</p>`}
    <button class="secondary" id="home">Zur Übersicht</button>`;
  $("#back").onclick = home; $("#home").onclick = home;
  window.scrollTo(0,0);
}
function preResult(X, r){
  currentView = "result";
  const p = pct(r);
  const rows = Object.entries(r.byFach).map(([f,v])=>({f, s:v.s, t:v.t, p:Math.round(v.s/v.t*100)})).sort((a,b)=>a.p-b.p);
  const weak = rows.filter(x=>x.p<60).map(x=>x.f), mid = rows.filter(x=>x.p>=60 && x.p<80).map(x=>x.f);
  let rec = weak.length ? `Hier lohnt sich besonders viel Zeit: ${weak.join(", ")}.` : "Kein Fach unter 60 %. Starke Ausgangslage.";
  if(mid.length) rec += ` Solide, aber mit Lücken: ${mid.join(", ")}.`;
  app.innerHTML = `
    <div class="top"><button class="link" id="back">‹ Übersicht</button></div>
    <div class="qtitle">${esc(X.name)}</div>
    <div class="score" style="color:var(--${level(p)})">${p} %</div>
    <p>${r.score} von ${r.total} richtig, ${(r.unknown||[]).length}× „Weiß ich nicht“</p>
    <div class="rec"><strong>${rec}</strong></div>
    <h2>Nach Fach</h2>
    ${rows.map(x=>`<div style="margin-bottom:12px"><div style="display:flex;justify-content:space-between;gap:10px"><span>${esc(x.f)}</span><span class="b-${level(x.p)}" style="font-weight:700">${x.s}/${x.t}</span></div>
      <div class="bar" style="margin:4px 0 0"><i style="width:${x.p}%;background:var(--${level(x.p)})"></i></div></div>`).join("")}
    ${historyHtml(r)}
    <p class="small">Die Tests zu jedem Fach findest du in der Übersicht. Für eine genauere Einschätzung: Ergebnis kopieren.</p>
    <button class="primary" id="again">${esc(X.name)} wiederholen</button>
    <button class="secondary" id="home">Zur Übersicht</button>`;
  $("#back").onclick = home; $("#home").onclick = home; $("#again").onclick = ()=>start(X.id);
  window.scrollTo(0,0);
}


/* ==================================================================
   Meister-Lernapp: App-Rahmen, Lernen, Karteikarten
   (Tests = core.js, Fragen = bank.js, Lernbegleiter = lernen.js)
=================================================================== */
const TABS = ["lernen","tests","klausuren","karten"];
function setTab(t){
  document.querySelectorAll(".tab").forEach(b=>b.setAttribute("aria-current", b.dataset.tab === t ? "page" : "false"));
  app.className = t === "tests" || t === "klausuren" ? "wrap" : "wrap wide";
  if(location.hash !== "#" + t){ try{ history.replaceState(null, "", "#" + t); }catch(e){} }
}
function openTab(t){ if(t === "tests") home(); else if(t === "klausuren") simHome(); else if(t === "karten") kartenHome(); else lernenHome(); }
function route(){ const h = (location.hash || "").slice(1); openTab(TABS.includes(h) ? h : "lernen"); }
window.addEventListener("hashchange", route);
document.querySelectorAll(".tab").forEach(b=>b.onclick = ()=>openTab(b.dataset.tab));
function armed(btn, label, fn){
  if(!btn) return;
  let t = null; const orig = btn.textContent;
  btn.onclick = ()=>{
    if(t){ clearTimeout(t); t = null; btn.textContent = orig; fn(); return; }
    btn.textContent = label; t = setTimeout(()=>{ t = null; btn.textContent = orig; }, 4000);
  };
}

/* ------------------ Inhalte & Fächer ------------------ */
const FACH_ORDER = ["Allgemeine Optik","Augenglasbestimmung","Biomedizin","Brillenanpassung","Brillenlehre","BWL","Fachliche Vorschriften","Kontaktlinsenlehre","Mathematik","Medizinische Terminologie","Physiologische Optik","Werkstoffkunde","Wiederholung"];
const isTestSet = n => !n.mix && !n.pre;
const fachOf = n => /^Wiederholung/.test(n.fach) ? "Wiederholung" : n.fach;
let CH = null;
function chapters(){
  if(CH) return CH;
  const list = [];
  (typeof LERNBEGLEITER !== "undefined" ? LERNBEGLEITER : []).forEach(b=>list.push({ id: "lb-" + b.id, kind: "lb", fach: b.fach, ph: b.phase || (b.test && getSet(b.test) ? areaOf(getSet(b.test)) : "p1"), title: b.title, sub: b.sub || phaseName(b.phase || "p1"), text: b.text, test: b.test || null }));
  TESTS.filter(isTestSet).forEach(n=>list.push({ id: "t-" + n.id, kind: "test", fach: fachOf(n), ph: areaOf(n), title: n.name, sub: phaseName(areaOf(n)) + " · Lernzettel aus dem Test", test: n.id }));
  list.forEach(c=>{
    const n = c.test ? getSet(c.test) : null;
    c.hay = (c.title + " \n " + (c.kind === "lb" ? c.text.replace(/\*\*|[#|>]+/g, " ").replace(/[ \t]+/g, " ") : n.qs.map(q=>q.q + " " + rightAnswer(q) + " " + q.e).join(" \n "))).toLowerCase();
  });
  CH = list; return list;
}
function faecher(){
  const fs = [...new Set(chapters().map(c=>c.fach))];
  return fs.sort((a,b)=>(FACH_ORDER.indexOf(a) + 1 || 99) - (FACH_ORDER.indexOf(b) + 1 || 99));
}
const chOf = f => chapters().filter(c=>c.fach === f);
/* Gliederung nach Zeitplan: erst die Phase, darin Lernbegleiter vor Lernzetteln */
const kindRank = c => c.kind === "lb" ? 0 : 1;
function byPhase(l){
  return PHASES.map(p=>({ p, items: l.filter(c=>c.ph === p.k).sort((a,b)=>kindRank(a) - kindRank(b)) })).filter(g=>g.items.length);
}
function ordered(f){ return byPhase(chOf(f)).flatMap(g=>g.items); }
const phaseCh = k => chapters().filter(c=>c.ph === k);
function phaseStats(k){
  const l = phaseCh(k), ts = l.filter(c=>c.kind === "test"), done = ts.filter(c=>store[c.test]);
  const avg = done.length ? Math.round(done.reduce((s,c)=>s + pct(store[c.test]), 0) / done.length) : null;
  return { tests: ts.length, done: done.length, avg, lb: l.length - ts.length };
}
function phaseTag(k){ const now = phaseNow(); return now.cur && now.cur.k === k ? "jetzt" : !now.cur && now.next && now.next.k === k ? "als Nächstes" : ""; }
function itemHtml(c, showFach){
  const n = c.test ? getSet(c.test) : null;
  const meta = (showFach ? esc(c.fach) + " · " : "") + (c.kind === "lb" ? "Lernbegleiter" : `Lernzettel · ${n.qs.length} Fragen${store[n.id] ? ` · ${store[n.id].attempts}× getestet` : ""}`);
  return `<button class="item" data-ch="${c.id}"><span class="t"><span class="name">${esc(c.title)}</span><span class="meta">${meta}</span></span>${c.kind === "lb" ? `<span class="badge b-open">lesen</span>` : testBadge(c.test)}</button>`;
}

/* Mini-Markdown für Lernbegleiter-Blöcke: ## Überschrift, - Liste, 1. Liste, | Tabelle |, > Hinweis, **fett** */
function inl(s){ return esc(s).replace(/\*\*(.+?)\*\*/g, "<strong>$1</strong>"); }
function md(txt){
  const L = String(txt).replace(/\r/g, "").split("\n"), out = [];
  let i = 0;
  const isList = s => /^\s*(-|\d+\.)\s+/.test(s), isTab = s => /^\s*\|/.test(s);
  while(i < L.length){
    const s = L[i];
    if(!s.trim()){ i++; continue; }
    if(/^#{2,3}\s/.test(s)){ const lv = s.startsWith("###") ? 4 : 3; out.push(`<h${lv}>${inl(s.replace(/^#+\s*/, ""))}</h${lv}>`); i++; continue; }
    if(isTab(s)){
      const rows = []; let sep = false;
      while(i < L.length && isTab(L[i])){ const r = L[i].trim(); if(/^\|[\s\-:|]+\|?$/.test(r)) sep = true; else rows.push(r.replace(/^\|/, "").replace(/\|$/, "").split("|").map(c=>c.trim())); i++; }
      const head = sep ? rows.shift() : null;
      out.push(`<div class="tscroll"><table>${head ? `<thead><tr>${head.map(c=>`<th>${inl(c)}</th>`).join("")}</tr></thead>` : ""}<tbody>${rows.map(r=>`<tr>${r.map(c=>`<td>${inl(c)}</td>`).join("")}</tr>`).join("")}</tbody></table></div>`);
      continue;
    }
    if(isList(s)){
      const items = [];
      while(i < L.length && isList(L[i])){ const m = L[i].match(/^(\s*)(-|\d+\.)\s+(.*)$/); items.push({ d: m[1].length >= 2 ? 1 : 0, o: m[2] !== "-", t: m[3] }); i++; }
      let h = "", depth = -1; const stack = [];
      items.forEach(it=>{
        while(depth > it.d){ h += `</li></${stack.pop()}>`; depth--; }
        const want = it.o ? "ol" : "ul";
        if(depth === it.d){ if(stack[stack.length - 1] === want) h += "</li>"; else { h += `</li></${stack.pop()}>`; depth--; } }
        while(depth < it.d){ const tag = depth + 1 === it.d ? want : "ul"; h += `<${tag}>`; stack.push(tag); depth++; }
        h += `<li>${inl(it.t)}`;
      });
      while(stack.length){ h += `</li></${stack.pop()}>`; }
      out.push(h); continue;
    }
    if(s.startsWith(">")){ const p = []; while(i < L.length && L[i].startsWith(">")){ p.push(L[i].replace(/^>\s?/, "")); i++; } out.push(`<p class="note">${inl(p.join(" "))}</p>`); continue; }
    const p = [s.trim()]; i++;
    while(i < L.length && L[i].trim() && !isList(L[i]) && !isTab(L[i]) && !/^#{2,3}\s/.test(L[i]) && !L[i].startsWith(">")){ p.push(L[i].trim()); i++; }
    out.push(`<p>${inl(p.join(" "))}</p>`);
  }
  return out.join("");
}
function figHtml(q, small){ const F = FIGS[q.fig]; return F ? `<figure class="fig${small ? " sm" : ""}">${F.svg}${markerSvg(q)}</svg><figcaption>${esc(F.cap)}</figcaption></figure>` : ""; }
function testBadge(id){ const r = store[id]; return r ? `<span class="badge b-${level(pct(r))}">${pct(r)} %</span>` : `<span class="badge b-open">offen</span>`; }

/* ------------------ Lernen ------------------ */
let lq = "", lFach = null, lPhase = null;
let lView = (()=>{ try{ return localStorage.getItem("ml-lview") === "zeit" ? "zeit" : "fach"; }catch(e){ return "fach"; } })();
function sideHtml(active){
  return `<aside class="side" aria-label="Fächer"><p class="small" style="margin:0 0 6px">Fächer</p>${faecher().map(f=>`<button data-fach="${esc(f)}" aria-current="${f === active}"><span>${esc(f)}</span><span class="small">${chOf(f).length}</span></button>`).join("")}</aside>`;
}
function bindSide(){ app.querySelectorAll("[data-fach]").forEach(b=>b.onclick = ()=>fachView(b.dataset.fach)); }
function fachStats(f){
  const ts = chOf(f).filter(c=>c.kind === "test"), done = ts.filter(c=>store[c.test]);
  const avg = done.length ? Math.round(done.reduce((s,c)=>s + pct(store[c.test]), 0) / done.length) : null;
  return { tests: ts.length, done: done.length, avg, lb: chOf(f).length - ts.length };
}
function lastTest(){
  let best = null;
  TESTS.filter(isTestSet).forEach(n=>{ const r = store[n.id]; if(r && (!best || (r.date || 0) > (store[best.id].date || 0))) best = n; });
  return best;
}
function todayStrip(){
  const c = cardCounts(), lt = lastTest();
  return `<div class="today">
    <div class="tcell"><span class="small">Karteikarten heute</span><b>${c.due + c.fresh}</b><span class="small">${c.due} fällig · ${c.fresh} neu</span>
      <button class="primary" id="tgo" ${c.due + c.fresh ? "" : "disabled"}>${c.due + c.fresh ? "Karten lernen" : "Alles erledigt"}</button></div>
    ${lt ? `<div class="tcell"><span class="small">Zuletzt getestet</span><b class="b-${level(pct(store[lt.id]))}">${pct(store[lt.id])} %</b><span class="small">${esc(lt.name)}</span>
      <button class="secondary" id="tlast">Lernzettel öffnen</button></div>` : ""}
  </div>`;
}
function lernenHome(){
  currentView = "lernen"; setTab("lernen"); lFach = null; lPhase = null;
  const fs = faecher();
  app.innerHTML = `<div class="lgrid">${sideHtml(null)}<section>
    <h1>Lernen</h1>
    <p class="lead">Lernbegleiter und Lernzettel zu jedem Test, nach Fach oder nach Zeitplan sortiert. Neue Inhalte kommen mit Updates automatisch dazu.</p>
    ${hintHtml("lernen") || (Object.keys(store).length >= 3 ? hintHtml("save") : "")}
    ${todayStrip()}
    ${wdhStrip()}
    <input id="lsearch" class="txt search" type="search" placeholder="Suchen, z. B. Pinguecula" aria-label="In allen Inhalten suchen" autocomplete="off" value="${esc(lq)}">
    <div id="lres"></div>
    <div class="seg" role="group" aria-label="Sortierung"><button data-lv="fach" aria-pressed="${lView === "fach"}">Nach Fach</button><button data-lv="zeit" aria-pressed="${lView === "zeit"}">Nach Zeitplan</button></div>
    <div class="fgrid" id="fgrid">${lView === "zeit" ? PHASES.filter(p=>phaseCh(p.k).length).map(p=>{
      const s = phaseStats(p.k), tag = phaseTag(p.k);
      return `<button class="fcard${tag === "jetzt" ? " now" : ""}" data-phase="${p.k}"><span class="fn">${esc(phaseName(p.k))}${tag ? ` <span class="ptag">${tag}</span>` : ""}</span>
        <span class="small">${esc(p.when)}</span>
        <span class="small">${s.tests} Lernzettel${s.lb ? ` · ${s.lb} Lernbegleiter` : ""}</span>
        <span class="small">${s.done} von ${s.tests} Tests gemacht${s.avg !== null ? ` · Ø ${s.avg} %` : ""}</span>
        <span class="meter"><i style="width:${s.tests ? Math.round(s.done / s.tests * 100) : 0}%"></i></span></button>`;
    }).join("") : fs.map(f=>{
      const s = fachStats(f);
      return `<button class="fcard" data-fach="${esc(f)}"><span class="fn">${esc(f)}</span>
        <span class="small">${s.tests} Lernzettel${s.lb ? ` · ${s.lb} Lernbegleiter` : ""}</span>
        <span class="small">${s.done} von ${s.tests} Tests gemacht${s.avg !== null ? ` · Ø ${s.avg} %` : ""}</span>
        <span class="meter"><i style="width:${s.tests ? Math.round(s.done / s.tests * 100) : 0}%"></i></span></button>`;
    }).join("")}</div>
    <div id="inst"></div>
    ${backupHtml()}
  </section></div>`;
  bindSide();
  const tg = $("#tgo"); if(tg) tg.onclick = ()=>kartenStart();
  bindWdhTip(); bindHints(); const wo = $("#wdhopen"); if(wo) wo.onclick = wdhView;
  app.querySelectorAll("[data-lv]").forEach(b=>b.onclick = ()=>{ lView = b.dataset.lv; try{ localStorage.setItem("ml-lview", lView); }catch(e){} lernenHome(); });
  app.querySelectorAll("[data-phase]").forEach(b=>b.onclick = ()=>phaseView(b.dataset.phase));
  const tl = $("#tlast"); if(tl) tl.onclick = ()=>chapterView("t-" + lastTest().id);
  const inp = $("#lsearch"); let deb = null;
  inp.oninput = ()=>{ clearTimeout(deb); deb = setTimeout(()=>{ lq = inp.value; searchRender(); }, 180); };
  if(lq) searchRender();
  updateInstall();
  bindBackup();
  window.scrollTo(0,0);
}
function snippet(hay, q){
  const i = hay.indexOf(q); if(i < 0) return "";
  const a = Math.max(0, i - 60), b = Math.min(hay.length, i + q.length + 80);
  const s = (a ? "…" : "") + hay.slice(a, b).replace(/\s+/g, " ") + (b < hay.length ? "…" : "");
  return esc(s).replace(new RegExp(q.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/&/g,"&amp;").replace(/</g,"&lt;").replace(/>/g,"&gt;"), "gi"), m=>`<mark>${m}</mark>`);
}
function searchRender(){
  const box = $("#lres"), grid = $("#fgrid"); if(!box) return;
  const q = lq.trim().toLowerCase();
  if(q.length < 2){ box.innerHTML = ""; grid.classList.remove("hidden"); return; }
  grid.classList.add("hidden");
  const hits = chapters().map(c=>({ c, n: c.hay.split(q).length - 1, t: c.title.toLowerCase().includes(q) })).filter(x=>x.n).sort((a,b)=>(b.t - a.t) || (b.n - a.n));
  box.innerHTML = hits.length ? `<p class="small">${hits.length} Treffer</p>${hits.slice(0, 40).map(x=>`<button class="item" data-ch="${x.c.id}"><span class="t"><span class="name">${esc(x.c.title)}</span><span class="meta">${esc(x.c.fach)} · ${x.n}× gefunden</span><span class="snip">${snippet(x.c.hay, q)}</span></span></button>`).join("")}`
    : `<p class="small">Nichts gefunden. Probier einen kürzeren Begriff.</p>`;
  box.querySelectorAll("[data-ch]").forEach(b=>b.onclick = ()=>chapterView(b.dataset.ch, q));
}
function fachView(f){
  currentView = "fach"; setTab("lernen"); lFach = f; lPhase = null;
  const l = chOf(f), s = fachStats(f);
  app.innerHTML = `<div class="lgrid">${sideHtml(f)}<section>
    <div class="top"><button class="link" id="back">‹ Alle Fächer</button></div>
    <h1>${esc(f)}</h1>
    <p class="lead">${s.done} von ${s.tests} Tests gemacht${s.avg !== null ? `, im Schnitt ${s.avg} %` : ""}. ${cardCounts(f).learned} von ${allCards().filter(c=>c.fach === f).length} Karteikarten gelernt.</p>
    <div class="row2"><button class="secondary" id="fcards" style="margin-top:0">Karteikarten nur aus ${esc(f)}</button></div>
    ${f === "Kontaktlinsenlehre" ? `<button class="item gentry" id="ggo"><span class="t"><span class="name">Grading nach Efron</span><span class="meta">Beispielbilder für 8 Befunde, Stufen 0–4, mit Doku-Training</span></span><span class="badge b-open">Bilder</span></button>` : ""}
    ${byPhase(l).map(g=>`<section class="subject"><h2>${esc(phaseName(g.p.k))}${phaseTag(g.p.k) ? ` <span class="ptag">${phaseTag(g.p.k)}</span>` : ""}</h2><p class="small" style="margin:-4px 0 8px">${esc(g.p.when)}</p>${g.items.map(c=>itemHtml(c)).join("")}</section>`).join("")}
  </section></div>`;
  bindSide();
  $("#back").onclick = lernenHome;
  $("#fcards").onclick = ()=>kartenStart({ fach: f });
  if($("#ggo")) $("#ggo").onclick = gradingView;
  app.querySelectorAll("[data-ch]").forEach(b=>b.onclick = ()=>chapterView(b.dataset.ch));
  window.scrollTo(0,0);
}
function phaseView(k){
  currentView = "phase"; setTab("lernen"); lFach = null; lPhase = k;
  const p = PH[k], l = phaseCh(k), s = phaseStats(k), tag = phaseTag(k);
  const fs = [...new Set(l.map(c=>c.fach))].sort((a,b)=>(FACH_ORDER.indexOf(a) + 1 || 99) - (FACH_ORDER.indexOf(b) + 1 || 99));
  app.innerHTML = `<div class="lgrid">${sideHtml(null)}<section>
    <div class="top"><button class="link" id="back">‹ Zeitplan</button></div>
    <h1>${esc(phaseName(k))}${tag ? ` <span class="ptag">${tag}</span>` : ""}</h1>
    <p class="lead">${esc(p.when)}. ${s.done} von ${s.tests} Tests gemacht${s.avg !== null ? `, im Schnitt ${s.avg} %` : ""}.</p>
    <div class="row2"><button class="secondary" id="pcards" style="margin-top:0">Karteikarten nur aus ${esc(p.chip)}</button></div>
    ${fs.map(f=>`<section class="subject"><h2>${esc(f)}</h2>${l.filter(c=>c.fach === f).sort((a,b)=>kindRank(a) - kindRank(b)).map(c=>itemHtml(c)).join("")}</section>`).join("")}
  </section></div>`;
  bindSide();
  $("#back").onclick = ()=>{ lView = "zeit"; lernenHome(); };
  $("#pcards").onclick = ()=>kartenStart({ phase: k });
  app.querySelectorAll("[data-ch]").forEach(b=>b.onclick = ()=>chapterView(b.dataset.ch));
  window.scrollTo(0,0);
}
function chapterView(id, hl){
  const c = chapters().find(x=>x.id === id); if(!c){ lernenHome(); return; }
  currentView = "chapter"; setTab("lernen"); lFach = c.fach; if(lPhase && c.ph !== lPhase) lPhase = null;
  const list = ordered(c.fach), idx = list.indexOf(c), prev = list[idx - 1], next = list[idx + 1];
  const n = c.test ? getSet(c.test) : null;
  let body;
  if(c.kind === "lb") body = md(c.text);
  else body = `<p class="small">Kurzfassung aus den ${n.qs.length} Testfragen: Frage, richtige Antwort, Erklärung.</p>` +
    n.qs.map(q=>`<div class="qa">${q.type === "label" ? figHtml(q, true) : ""}<div class="qq">${esc(q.q)}</div><div class="aa">${answerHtml(q)}</div><div class="ee">${esc(q.e)}</div></div>`).join("");
  const cc = n ? allCards().filter(k=>k.n.id === n.id) : [];
  const learned = cc.filter(k=>cs.c[k.k]).length;
  app.innerHTML = `<div class="lgrid">${sideHtml(c.fach)}<section>
    <div class="top"><button class="link" id="back">‹ ${esc(lPhase ? PH[lPhase].chip : c.fach)}</button><span class="count">${idx + 1} von ${list.length}</span></div>
    <div class="kind">${esc(c.sub)}</div>
    <h1>${esc(c.title)}</h1>
    ${n ? `<div class="row2">
      <button class="primary" id="ctest" style="margin-top:0">Test starten${store[n.id] ? ` · zuletzt ${pct(store[n.id])} %` : ""}</button>
      <button class="secondary" id="ccards" style="margin-top:0">Karteikarten (${learned}/${cc.length} gelernt)</button></div>`
      : `<p class="small">Zu diesem Thema gibt es noch keinen Test.</p>`}
    <article class="prose" id="prose">${body}</article>
    <div class="pn">${prev ? `<button class="secondary" data-ch="${prev.id}">‹ ${esc(prev.title)}</button>` : "<span></span>"}${next ? `<button class="secondary" data-ch="${next.id}">${esc(next.title)} ›</button>` : "<span></span>"}</div>
  </section></div>`;
  bindSide();
  $("#back").onclick = ()=>lPhase ? phaseView(lPhase) : fachView(c.fach);
  if(n){ $("#ctest").onclick = ()=>start(n.id); $("#ccards").onclick = ()=>kartenStart({ test: n.id }); }
  app.querySelectorAll(".pn [data-ch]").forEach(b=>b.onclick = ()=>chapterView(b.dataset.ch));
  window.scrollTo(0,0);
  if(hl) markIn($("#prose"), hl);
}
function markIn(root, q){
  if(!root || !q) return;
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), nodes = [];
  while(w.nextNode()) if(w.currentNode.nodeValue.toLowerCase().includes(q)) nodes.push(w.currentNode);
  nodes.forEach(t=>{
    const s = t.nodeValue, low = s.toLowerCase(), frag = document.createDocumentFragment(); let i = 0, j;
    while((j = low.indexOf(q, i)) >= 0){ frag.appendChild(document.createTextNode(s.slice(i, j))); const m = document.createElement("mark"); m.textContent = s.slice(j, j + q.length); frag.appendChild(m); i = j + q.length; }
    frag.appendChild(document.createTextNode(s.slice(i))); t.parentNode.replaceChild(frag, t);
  });
  const first = root.querySelector("mark"); if(first && first.scrollIntoView) first.scrollIntoView({ block: "center" });
}

/* ------------------ Karteikarten ------------------ */
const CKEY = "meister-karten";
function normCards(o){ o = o || {}; return { v: 1, c: o.c || {}, day: o.day || { d: "", n: 0 }, cfg: Object.assign({ newPerDay: 20, onlyDone: false, faecher: [], phasen: [] }, o.cfg || {}), at: o.at || 0 }; }
function loadCards(){ try{ const r = localStorage.getItem(CKEY); if(r) return normCards(JSON.parse(r)); }catch(e){} return normCards({}); }
let cs = loadCards();
const dayNo = t => Math.round(dayStart(t) / DAY);
const todayKey = ()=>{ const d = new Date(); return d.getFullYear() + "-" + String(d.getMonth() + 1).padStart(2, "0") + "-" + String(d.getDate()).padStart(2, "0"); };
function shiftDayNo(d){ const p = PRAESENZ.find(([a,b])=>d >= dayNo(dateOf(a)) && d <= dayNo(dateOf(b))); return p ? dayNo(dateOf(p[1])) + 1 : d; }
let CARDS = null;
function allCards(){
  if(CARDS) return CARDS;
  CARDS = [];
  const oi = id => { const i = NEW_ORDER.indexOf(id); return i < 0 ? 1000 + TESTS.findIndex(n=>n.id === id) : i; };
  TESTS.filter(isTestSet).sort((a,b)=>(phaseRank(areaOf(a)) - phaseRank(areaOf(b))) || (oi(a.id) - oi(b.id)))
    .forEach(n=>n.qs.forEach(q=>CARDS.push({ k: n.id + "|" + q.id, n, q, fach: fachOf(n), ph: areaOf(n) })));
  return CARDS;
}
const newToday = ()=>cs.day.d === todayKey() ? cs.day.n : 0;
function inScope(c, opt){
  if(opt && opt.test) return c.n.id === opt.test;
  if(opt && opt.fach) return c.fach === opt.fach;
  if(opt && opt.phase) return c.ph === opt.phase;
  return (!cs.cfg.faecher.length || cs.cfg.faecher.includes(c.fach)) && (!cs.cfg.phasen.length || cs.cfg.phasen.includes(c.ph));
}
function freshPool(opt){
  const anyDone = TESTS.some(n=>isTestSet(n) && store[n.id]);
  return allCards().filter(c=>!cs.c[c.k] && inScope(c, opt) && (opt && (opt.test || opt.fach || opt.phase) ? true : (!cs.cfg.onlyDone || !anyDone || store[c.n.id])));
}
function cardCounts(fach){
  const today = dayNo(Date.now()), opt = fach ? { fach } : null;
  const pool = allCards().filter(c=>inScope(c, opt));
  const due = pool.filter(c=>cs.c[c.k] && cs.c[c.k][0] <= today).length;
  const fresh = Math.min(freshPool(opt).length, Math.max(0, cs.cfg.newPerDay - newToday()));
  return { due, fresh, learned: pool.filter(c=>cs.c[c.k]).length, total: pool.length };
}
function nextState(k, g){
  const s = cs.c[k];
  let ivl = s ? s[1] : 0, ease = s ? s[2] : 250, reps = s ? s[3] : 0, lapses = s ? s[4] : 0, again = false;
  if(g === 1){ again = true; if(s && ivl > 0){ lapses++; ease = Math.max(130, ease - 20); } ivl = 0; }
  else if(ivl === 0){ if(g === 2) again = true; else { ivl = g === 4 ? 4 : 1; if(g === 4) ease += 15; reps++; } }
  else if(g === 2){ ivl = Math.max(ivl + 1, Math.round(ivl * 1.2)); ease = Math.max(130, ease - 15); reps++; }
  else if(g === 3){ ivl = Math.max(ivl + 1, Math.round(ivl * ease / 100)); reps++; }
  else { ivl = Math.max(ivl + 2, Math.round(ivl * ease / 100 * 1.3)); ease += 15; reps++; }
  const today = dayNo(Date.now());
  return { st: [again ? today : shiftDayNo(today + ivl), ivl, ease, reps, lapses, Date.now()], again, ivl };
}
function ivlText(x){ if(x.again) return "gleich nochmal"; const d = x.st[0] - dayNo(Date.now()); if(d !== x.ivl) return "nach der Präsenz"; return d <= 1 ? "morgen" : d < 30 ? `in ${d} Tagen` : d < 365 ? `in ${Math.round(d / 30)} Mon.` : `in ${(d / 365).toFixed(1).replace(".", ",")} J.`; }
function saveCardsLocal(){ try{ localStorage.setItem(CKEY, JSON.stringify(cs)); }catch(e){} }
let cardRef = null, cardWriting = false, cardPending = false, cardTimer = null;
function saveCards(){ cs.at = Date.now(); saveCardsLocal(); updateBadge(); if(cardRef){ clearTimeout(cardTimer); cardTimer = setTimeout(pushCards, 800); } }
async function pushCards(){
  if(!cardRef) return;
  if(cardWriting){ cardPending = true; return; }
  cardWriting = true;
  try{ await cardRef.set(JSON.parse(JSON.stringify(cs))); }
  catch(e){ if(e && (e.code === "invalid_argument" || e.code === "not_granted" || e.code === "revoked")) cardRef = null; }
  cardWriting = false;
  if(cardPending){ cardPending = false; pushCards(); }
}
function mergeCards(a, b){
  const out = normCards({});
  out.c = Object.assign({}, a.c);
  Object.entries(b.c).forEach(([k,v])=>{ if(!out.c[k] || (v[5] || 0) > (out.c[k][5] || 0)) out.c[k] = v; });
  out.day = a.day.d === b.day.d ? { d: a.day.d, n: Math.max(a.day.n, b.day.n) } : (a.day.d > b.day.d ? a.day : b.day);
  out.cfg = (b.at || 0) >= (a.at || 0) ? b.cfg : a.cfg;
  out.at = Math.max(a.at || 0, b.at || 0);
  return out;
}
async function initCardSync(){
  try{
    if(!window.claude || typeof window.claude.use !== "function") return;
    const [db, user] = await Promise.all([window.claude.use("db"), window.claude.use("user")]);
    const uid = user && typeof user.id === "function" ? await user.id() : null;
    if(!db || !uid) return;
    const ref = db.doc("data/users/" + uid + "/karten");
    const snap = await ref.get();
    const remote = snap.exists ? normCards(snap.data()) : null;
    const before = JSON.stringify(remote);
    if(remote) cs = mergeCards(remote, cs);
    saveCardsLocal(); cardRef = ref; updateBadge();
    if(JSON.stringify(cs) !== before) await pushCards();
    if(currentView === "karten") kartenHome();
  }catch(e){}
}
function updateBadge(){ const el = $("#duecnt"); if(!el) return; const d = cardCounts().due; el.textContent = d ? String(d) : ""; el.classList.toggle("hidden", !d); }

function kartenHome(){
  currentView = "karten"; setTab("karten");
  const c = cardCounts(), pz = praesenzAt(Date.now()), fs = faecher().filter(f=>allCards().some(k=>k.fach === f));
  const sel = cs.cfg.faecher, today = dayNo(Date.now());
  app.innerHTML = `
    <h1>Karteikarten</h1>
    <p class="lead">Alle Testfragen als Karten: Antwort im Kopf geben, aufdecken, ehrlich bewerten. Die App plant, wann jede Karte wiederkommt.</p>
    ${pz ? `<p class="note">Präsenzphase bis ${fmtDay(dateOf(pz[1]))}: Karteikarten sind freiwillig. Was du jetzt lernst, kommt frühestens danach wieder.</p>` : ""}
    <div class="stats"><div class="stat"><b>${c.due}</b><span class="small">heute fällig</span></div><div class="stat"><b>${c.fresh}</b><span class="small">neue heute</span></div><div class="stat"><b>${c.learned}</b><span class="small">von ${c.total} gelernt</span></div></div>
    <button class="primary" id="kgo" ${c.due + c.fresh ? "" : "disabled"}>${c.due + c.fresh ? `Lernen starten · ${c.due + c.fresh} Karten` : "Für heute alles erledigt"}</button>
    ${!c.fresh && !c.due && cs.cfg.onlyDone && freshPool({}).length === 0 && allCards().some(k=>!cs.c[k.k] && inScope(k)) ? `<p class="small">Neue Karten kommen nur aus Tests, die du schon gemacht hast. Schalte das unten aus, um auch andere Themen zu lernen.</p>` : ""}
    <h2>Einstellungen</h2>
    <div class="setrow"><span>Neue Karten pro Tag</span><span class="stepper"><button id="nminus" aria-label="weniger">−</button><b id="nper">${cs.cfg.newPerDay}</b><button id="nplus" aria-label="mehr">+</button></span></div>
    <label class="setrow"><span>Neue Karten nur aus Tests, die ich schon gemacht habe</span><input type="checkbox" id="onlydone" ${cs.cfg.onlyDone ? "checked" : ""}></label>
    <p class="small" style="margin:14px 0 6px">Fächer</p>
    <div class="chipsel"><button data-f="" aria-pressed="${!sel.length}">Alle</button>${fs.map(f=>`<button data-f="${esc(f)}" aria-pressed="${sel.includes(f)}">${esc(FACH_SHORT[f] || f)}</button>`).join("")}</div>
    <p class="small" style="margin:14px 0 6px">Zeitraum</p>
    <div class="chipsel"><button data-p="" aria-pressed="${!cs.cfg.phasen.length}">Alle</button>${PHASES.filter(p=>allCards().some(k=>k.ph === p.k)).map(p=>`<button data-p="${p.k}" aria-pressed="${cs.cfg.phasen.includes(p.k)}">${esc(p.chip)}</button>`).join("")}</div>
    <h2>Fortschritt nach Fach</h2>
    ${fs.map(f=>{ const p = allCards().filter(k=>k.fach === f), l = p.filter(k=>cs.c[k.k]).length, d = p.filter(k=>cs.c[k.k] && cs.c[k.k][0] <= today).length;
      return `<button class="frow" data-start="${esc(f)}"><span>${esc(f)}</span><span class="small">${l}/${p.length}${d ? ` · <b class="b-mid">${d} fällig</b>` : ""}</span><span class="meter" style="grid-column:1/-1"><i style="width:${Math.round(l / p.length * 100)}%"></i></span></button>`; }).join("")}
    <details class="rules"><summary>So funktionieren die Bewertungen</summary>
      <p><b>Nochmal:</b> wusste ich nicht, die Karte kommt gleich in dieser Runde wieder. <b>Schwer:</b> nur mit Mühe, kürzerer Abstand. <b>Gut:</b> saß, der Abstand wächst (1 Tag, dann etwa das 2,5-Fache). <b>Leicht:</b> sofort gewusst, größerer Sprung.</p>
      <p>Neue Karten kommen in der Reihenfolge des Kurses: Grundkurs, ES1, P1, ES2. Ein Tipp auf ein Fach unter „Fortschritt“ startet eine Runde nur mit diesem Fach.</p></details>
    <p class="small" style="margin-top:14px">${cardRef ? "Fortschritt wird in deinem Claude-Konto gespeichert und ist auf Handy und Laptop gleich." : "Fortschritt wird auf diesem Gerät gespeichert. Sichern kannst du ihn unten im Bereich „Lernen“."}</p>`;
  const go = $("#kgo"); if(go) go.onclick = ()=>kartenStart();
  $("#nminus").onclick = ()=>{ cs.cfg.newPerDay = Math.max(0, cs.cfg.newPerDay - 5); saveCards(); kartenHome(); };
  $("#nplus").onclick = ()=>{ cs.cfg.newPerDay = Math.min(100, cs.cfg.newPerDay + 5); saveCards(); kartenHome(); };
  $("#onlydone").onchange = e=>{ cs.cfg.onlyDone = e.target.checked; saveCards(); kartenHome(); };
  app.querySelectorAll("[data-f]").forEach(b=>b.onclick = ()=>{
    const f = b.dataset.f;
    if(!f) cs.cfg.faecher = []; else cs.cfg.faecher = sel.includes(f) ? sel.filter(x=>x !== f) : sel.concat([f]);
    saveCards(); kartenHome();
  });
  app.querySelectorAll("[data-p]").forEach(b=>b.onclick = ()=>{
    const k = b.dataset.p, ps = cs.cfg.phasen;
    cs.cfg.phasen = !k ? [] : ps.includes(k) ? ps.filter(x=>x !== k) : ps.concat([k]);
    saveCards(); kartenHome();
  });
  app.querySelectorAll("[data-start]").forEach(b=>b.onclick = ()=>kartenStart({ fach: b.dataset.start }));
  window.scrollTo(0,0);
}
let ses = null;
function kartenStart(opt){
  const today = dayNo(Date.now());
  const due = shuffle(allCards().filter(c=>inScope(c, opt) && cs.c[c.k] && (cs.c[c.k][0] <= today || (opt && opt.weak && isWeakCard(cs.c[c.k])))));
  const room = opt && opt.test ? 40 : opt && (opt.fach || opt.phase) ? Math.max(10, cs.cfg.newPerDay - newToday()) : Math.max(0, cs.cfg.newPerDay - newToday());
  const fresh = freshPool(opt || {}).slice(0, room);
  const queue = []; let i = 0, j = 0;
  while(i < due.length || j < fresh.length){ if(i < due.length) queue.push(due[i++]); if(i < due.length) queue.push(due[i++]); if(j < fresh.length) queue.push(fresh[j++]); }
  if(!queue.length){
    currentView = "kdone"; setTab("karten");
    app.innerHTML = `<div class="top"><button class="link" id="back">‹ Karteikarten</button></div><h1>Nichts fällig</h1><p class="lead">${opt && opt.test ? "Alle Karten aus diesem Test sind für heute gelernt." : "Für diese Auswahl ist heute nichts dran."}</p><button class="secondary" id="home">Zur Übersicht</button>`;
    $("#back").onclick = kartenHome; $("#home").onclick = kartenHome; return;
  }
  ses = { queue, total: queue.length, done: 0, g: { 1: 0, 2: 0, 3: 0, 4: 0 }, opt: opt || null, seen: new Set() };
  cardView();
}
const needsOpts = q => q.type === "mc" && /welche (aussage|der folgenden|kombination|reihenfolge|zuordnung|antwort|beschreibung)|stimmt|falsch|richtig\?|trifft|gehört nicht|nicht zu|passt nicht|ausnahme|keine? /i.test(q.q);
function cardView(){
  currentView = "card"; setTab("karten");
  const c = ses.queue[0], q = c.q, isNew = !cs.c[c.k];
  const opts = q.type === "mc" ? `<ul class="copts">${q.o.map(o=>`<li>${esc(o)}</li>`).join("")}</ul>` : "";
  const preview = [1,2,3,4].map(g=>ivlText(nextState(c.k, g)));
  app.innerHTML = `
    <div class="top"><button class="link" id="back">‹ Karteikarten</button><span class="count">${ses.queue.length} übrig</span></div>
    <div class="bar"><i style="width:${ses.done / (ses.done + ses.queue.length) * 100}%"></i></div>
    ${hintHtml("card")}
    <div class="card">
      <div class="qtitle">${esc(c.fach)} · ${esc(c.n.name)}${isNew ? ` · <span class="newtag">neu</span>` : ""}</div>
      ${q.type === "label" ? figHtml(q) : ""}
      <div class="front">${esc(q.q)}</div>
      ${q.type === "num" ? `<p class="hint">Rechenaufgabe: Ergebnis in ${esc(q.unit)}${q.hint ? ` · Tipp: ${esc(q.hint)}` : ""}</p>` : ""}
      ${q.type === "open" ? `<p class="hint">Offene Frage${q.pts ? ` · ${q.pts} Punkte` : ""}: Antworte in Stichworten, dann aufdecken.</p>` : ""}
      ${q.type === "mc" ? (needsOpts(q) ? opts : `<button class="link" id="showo">Auswahl anzeigen</button><div id="optbox" class="hidden">${opts}</div>`) : ""}
      <div id="ansbox" class="ansbox hidden"><div class="ans">${answerHtml(q)}</div><p>${esc(q.e)}</p></div>
    </div>
    <button class="primary" id="flip">Antwort zeigen</button>
    <div class="rate hidden" id="rate" role="group" aria-label="Wie gut saß die Antwort?">
      <button class="r1" data-g="1">Nochmal<small>${preview[0]}</small></button>
      <button class="r2" data-g="2">Schwer<small>${preview[1]}</small></button>
      <button class="r3" data-g="3">Gut<small>${preview[2]}</small></button>
      <button class="r4" data-g="4">Leicht<small>${preview[3]}</small></button>
    </div>
    <p class="small kbd">Tastatur: Leertaste deckt auf, 1–4 bewertet.</p>`;
  $("#back").onclick = kartenHome;
  const so = $("#showo"); if(so) so.onclick = ()=>{ $("#optbox").classList.remove("hidden"); so.remove(); };
  $("#flip").onclick = flipCard; bindHints();
  app.querySelectorAll("[data-g]").forEach(b=>b.onclick = ()=>rateCard(+b.dataset.g));
  window.scrollTo(0,0);
}
function flipCard(){
  if(currentView !== "card") return;
  $("#ansbox").classList.remove("hidden"); $("#flip").classList.add("hidden"); $("#rate").classList.remove("hidden");
  const ob = $("#optbox"); if(ob) ob.classList.remove("hidden"); const so = $("#showo"); if(so) so.remove();
  const q = ses.queue[0].q;
  if(q.type === "mc"){ app.querySelectorAll(".copts li").forEach((li,i)=>{ if(i === q.a) li.classList.add("ok"); }); }
  const tb = app.querySelector(".tipbox"); if(tb) tb.remove();
  const rh = hintHtml("rate"); if(rh){ $("#rate").insertAdjacentHTML("beforebegin", rh); $("#rate").classList.add("pulse"); bindHints(); }
  const r = app.querySelector("#rate [data-g='3']"); if(r) r.focus({ preventScroll: true });
}
function rateCard(g){
  if(currentView !== "card" || $("#rate").classList.contains("hidden")) return;
  const c = ses.queue.shift(), wasNew = !cs.c[c.k];
  if(wasNew && !ses.seen.has(c.k)){ if(cs.day.d !== todayKey()) cs.day = { d: todayKey(), n: 0 }; cs.day.n++; }
  ses.seen.add(c.k);
  const x = nextState(c.k, g);
  cs.c[c.k] = x.st;
  ses.g[g]++;
  wdhCount(1);
  if(x.again) ses.queue.splice(Math.min(ses.queue.length, 3 + Math.floor(Math.random() * 3)), 0, c);
  else ses.done++;
  saveCards();
  ses.queue.length ? cardView() : kartenDone();
}
function kartenDone(){
  currentView = "kdone"; setTab("karten");
  const n = ses.done, g = ses.g;
  app.innerHTML = `
    <div class="top"><button class="link" id="back">‹ Karteikarten</button></div>
    <h1>Runde geschafft</h1>
    <p class="lead">${n} ${n === 1 ? "Karte" : "Karten"} gelernt. ${g[1] ? `${g[1]}× „Nochmal“ – genau diese Karten bringen dich weiter.` : "Ohne ein einziges „Nochmal“. Stark."}</p>
    <div class="stats"><div class="stat"><b>${g[1]}</b><span class="small">Nochmal</span></div><div class="stat"><b>${g[2]}</b><span class="small">Schwer</span></div><div class="stat"><b>${g[3] + g[4]}</b><span class="small">Gut/Leicht</span></div></div>
    ${wdhTipHtml()}
    <button class="primary" id="home">Zur Übersicht</button>
    <button class="secondary" id="learn">Zum Lernen-Bereich</button>`;
  bindWdhTip();
  $("#back").onclick = kartenHome; $("#home").onclick = kartenHome; $("#learn").onclick = lernenHome;
  window.scrollTo(0,0);
}
document.addEventListener("keydown", e=>{
  const tg = e.target; if(currentView !== "card" || (tg && tg.closest && tg.closest("input,textarea,select"))) return;
  if((e.key === " " || e.key === "Enter") && $("#rate").classList.contains("hidden")){ e.preventDefault(); flipCard(); }
  else if(/^[1-4]$/.test(e.key)){ e.preventDefault(); rateCard(+e.key); }
});

/* ------------------ Sichern & Übertragen ------------------ */
const STANDALONE = !window.claude;
function backupCode(){
  const o = { app: "meister-lernapp", v: 1, at: Date.now(), store, prog, errs, resetAt, cards: cs, sim: simHist };
  return btoa(unescape(encodeURIComponent(JSON.stringify(o))));
}
function restoreCode(text){
  const o = JSON.parse(decodeURIComponent(escape(atob(String(text).replace(/\s+/g, "")))));
  if(!o || o.app !== "meister-lernapp") throw new Error("kein Sicherungscode");
  resetAt = Math.max(resetAt, Number(o.resetAt) || 0);
  store = mergeStores(o.store || {}, store, resetAt);
  prog = mergeTs(o.prog, prog); errs = mergeTs(o.errs, errs);
  if(o.cards) cs = mergeCards(normCards(o.cards), cs);
  if(Array.isArray(o.sim)){ const seen = new Set(simHist.map(h=>h.at)); o.sim.forEach(h=>{ if(h && h.at && !seen.has(h.at)) simHist.push(h); }); simHist.sort((a,b)=>b.at - a.at); saveSimHist(); }
  save(); saveCards();
}
function backupHtml(){
  return `<details class="rules" id="backup"><summary>Fortschritt sichern oder übertragen</summary>
    <p>${STANDALONE ? "Dein Fortschritt liegt nur auf diesem Gerät. Sichere ihn ab und zu, und nimm den Code mit, wenn du das Gerät wechselst." : "Mit diesem Code nimmst du deinen Fortschritt in die eigenständige Web-App mit."}</p>
    <button class="secondary" id="bcopy">Sicherungscode kopieren</button>
    ${STANDALONE ? `<button class="secondary" id="bfile">Als Datei speichern</button>` : ""}
    <textarea id="bin" placeholder="Sicherungscode hier einfügen" aria-label="Sicherungscode einfügen" style="margin-top:12px;min-height:90px"></textarea>
    <label class="secondary" style="text-align:center;cursor:pointer">Sicherungsdatei wählen<input type="file" id="bpick" accept=".txt,text/plain" class="hidden"></label>
    <button class="primary" id="bload">Code einspielen</button>
    <div class="toast" id="btoast" role="status"></div></details>`;
}
function bindBackup(){
  const t = $("#btoast"); if(!t) return;
  const say = (m, bad)=>{ t.textContent = m; t.style.color = bad ? "var(--bad)" : "var(--good)"; };
  $("#bcopy").onclick = ()=>{ const c = backupCode();
    if(navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(c).then(()=>say("Kopiert. Gut aufheben, z. B. in einer Notiz.")).catch(()=>{ $("#bin").value = c; say("Kopieren ging nicht: Code steht im Feld, bitte markieren und kopieren.", true); });
    else { $("#bin").value = c; say("Code steht im Feld, bitte markieren und kopieren."); } };
  const bf = $("#bfile"); if(bf) bf.onclick = ()=>{ const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([backupCode()], { type: "text/plain" })); a.download = "meister-lernapp-sicherung-" + todayKey() + ".txt"; document.body.appendChild(a); a.click(); a.remove(); say("Datei gespeichert."); };
  $("#bpick").onchange = e=>{ const f = e.target.files[0]; if(!f) return; f.text().then(x=>{ $("#bin").value = x.trim(); say("Datei geladen, jetzt „Code einspielen“."); }); };
  $("#bload").onclick = ()=>{ const v = $("#bin").value.trim(); if(!v){ say("Erst einen Code einfügen.", true); return; }
    try{ restoreCode(v); say("Eingespielt. Dein Fortschritt ist zusammengeführt."); updateBadge(); }catch(e){ say("Das ist kein gültiger Sicherungscode.", true); } };
}

/* ------------------ Desktop-App ------------------ */
let desk = null, instState = null;
async function initDesktop(){
  try{
    if(!window.claude || typeof window.claude.use !== "function") return;
    desk = await window.claude.use("desktop");
    if(desk && desk.install && typeof desk.install.state === "function"){ instState = await desk.install.state(); updateInstall(); }
  }catch(e){}
}
function updateInstall(){
  const box = $("#inst"); if(!box) return;
  if(instState === "available") box.innerHTML = `<div class="rec"><strong>Als Desktop-App nutzen</strong><p class="small" style="margin:4px 0 0">Mit eigenem Fenster und Symbol auf deinem Laptop.</p><button class="secondary" id="instb">Installieren</button></div>`;
  else if(instState === "installed" && desk.install.open) box.innerHTML = `<button class="secondary" id="instb">In der Desktop-App öffnen</button>`;
  else { box.innerHTML = ""; return; }
  $("#instb").onclick = async ()=>{ try{ if(instState === "available"){ await desk.install.request(); instState = await desk.install.state(); updateInstall(); } else desk.install.open(); }catch(e){} };
}

/* Tests aus dem Lernen-Bereich öffnen: Reiter mitziehen */
const startTest = start;
start = function(id){ setTab(backTo ? "klausuren" : "tests"); startTest(id); };

/* ------------------ Tipps im richtigen Moment (statt langer Anleitung vorab) ------------------ */
const HINT_KEY = "ml-hints";
let hints = (()=>{ try{ return JSON.parse(localStorage.getItem(HINT_KEY) || "{}"); }catch(e){ return {}; } })();
function saveHints(){ try{ localStorage.setItem(HINT_KEY, JSON.stringify(hints)); }catch(e){} }
const HINTS = {
  lernen: { t: "Hier liest du", h: "Oben wählst du „Nach Fach“ oder „Nach Zeitplan“. Die Phase, in der du gerade bist, ist mit <b>jetzt</b> markiert. Zu jedem Test gibt es einen Lernzettel zum Durchlesen." },
  tests: { t: "So findest du den richtigen Test", h: "Die Tests sind nach Kursphase sortiert. Fang mit der Phase an, die mit <b>jetzt</b> markiert ist. Mit „‹ Pause“ unterbrichst du einen Test und machst später an derselben Stelle weiter." },
  open: { t: "Offene Frage wie in der Klausur", h: "Schreib deine Antwort in Stichworten, hier oder auf Papier. Dann „Lösung zeigen“ und ehrlich abhaken, was du hattest. Ab drei Vierteln der Punkte zählt sie als richtig, sonst kommt sie in deine Fehlerliste." },
  num: { t: "Rechenaufgabe", h: "Erst auf Papier rechnen, dann nur die Zahl eintippen. Komma oder Punkt ist egal, kleine Rundungsunterschiede zählen als richtig." },
  result: { t: "So liest du dein Ergebnis", h: `<span class="badge b-good">ab 80 %</span> sitzt &nbsp;<span class="badge b-mid">60–79 %</span> Fehler nacharbeiten &nbsp;<span class="badge b-bad">unter 60 %</span> Thema nochmal lesen.<br>Am schnellsten besser wirst du mit „Nur die Fehler wiederholen“.` },
  card: { t: "Erst denken, dann aufdecken", h: "Gib die Antwort im Kopf oder laut, bevor du auf „Antwort zeigen“ tippst. Nur so merkst du, ob du es wirklich weißt." },
  rate: { t: "Jetzt ehrlich bewerten", h: "<b>Nochmal</b> = wusste ich nicht · <b>Schwer</b> = nur mit Mühe · <b>Gut</b> = saß · <b>Leicht</b> = sofort gewusst. Danach plant die App, wann die Karte wiederkommt. Wer zu oft „Gut“ drückt, sieht schwierige Karten zu selten." },
  wdh: { t: "Deine Wiederholungsliste", h: "Sie entsteht aus deinen Tests und Karteikarten. Am besten erst lesen (Lernzettel oder Lernbegleiter), dann gezielt üben." },
  save: { t: "Fortschritt sichern", h: "Dein Fortschritt liegt nur auf diesem Gerät. Ganz unten unter Lernen sicherst du ihn oder nimmst ihn auf ein anderes Gerät mit." }
};
/* Jeder Tipp erscheint, bis man „Verstanden“ tippt, höchstens aber dreimal. */
function hintHtml(k){
  const H = HINTS[k]; if(!H || hints[k] === -1) return "";
  if((hints[k] || 0) >= 3){ hints[k] = -1; saveHints(); return ""; }
  hints[k] = (hints[k] || 0) + 1; saveHints();
  return `<div class="tipbox" role="note"><span class="tk">Tipp</span><b>${esc(H.t)}</b><p>${H.h}</p><button class="link" type="button" data-hok="${k}">Verstanden</button></div>`;
}
function bindHints(){
  app.querySelectorAll("[data-hok]").forEach(b=>b.onclick = ()=>{ hints[b.dataset.hok] = -1; saveHints(); const box = b.closest(".tipbox"); if(box) box.remove(); });
}

/* ------------------ Wiederholungs-Tipp: nach X Antworten sagen, was man selbst nochmal lesen sollte ------------------ */
const WDH_KEY = "ml-wdh", WDH_STEPS = [25, 50, 100, 0];
let wdh = (()=>{ const d = { n: 0, every: 50, pending: false }; try{ return Object.assign(d, JSON.parse(localStorage.getItem(WDH_KEY) || "{}")); }catch(e){ return d; } })();
function saveWdh(){ try{ localStorage.setItem(WDH_KEY, JSON.stringify(wdh)); }catch(e){} }
function wdhCount(k){
  if(!wdh.every) return;
  wdh.n += k || 1;
  if(wdh.n >= wdh.every){ wdh.n = 0; wdh.pending = true; }
  saveWdh();
}
const isWeakCard = st => !!st && (st[4] > 0 || st[2] < 250);
let ORIGIN = null;
function originOf(qid){
  if(!ORIGIN){ ORIGIN = {}; TESTS.filter(isTestSet).forEach(n=>n.qs.forEach(q=>{ ORIGIN[q.id] = n.id; })); }
  return ORIGIN[qid];
}
function wdhList(){
  const R = {};
  const get = id => { const n = id && getSet(id); if(!n || !isTestSet(n)) return null; return R[id] = R[id] || { n, p: null, errs: new Set(), seen: 0, weak: 0, lapses: 0 }; };
  TESTS.forEach(n=>{ if(!isTestSet(n) || !store[n.id]) return; const p = pct(store[n.id]); if(p < 80) get(n.id).p = p; });
  Object.keys(errs).forEach(id=>openErrs(id).forEach(qid=>{ const r = get(originOf(qid) || id); if(r) r.errs.add(qid); }));
  const C = {};
  allCards().forEach(c=>{ const st = cs.c[c.k]; if(!st) return; const x = C[c.n.id] = C[c.n.id] || { seen: 0, weak: 0, lapses: 0 }; x.seen++; if(isWeakCard(st)){ x.weak++; x.lapses += st[4]; } });
  Object.keys(C).forEach(id=>{ const x = C[id];
    if(x.weak && (x.weak >= 3 || x.weak / x.seen >= 0.25)){ const r = get(id); if(r) Object.assign(r, x); }
    else if(R[id]) Object.assign(R[id], x); });
  return Object.values(R).map(r=>{
    const testW = r.p === null ? 0 : 80 - r.p;
    const errW = Math.round(50 * r.errs.size / r.n.qs.length);
    const cardW = r.seen ? Math.round(60 * r.weak / r.seen) + Math.min(20, r.lapses * 2) : 0;
    r.score = testW + errW + cardW;
    r.why = [];
    if(r.p !== null) r.why.push({ t: `Test ${r.p} %`, c: level(r.p) });
    if(r.errs.size) r.why.push({ t: `${r.errs.size} ${r.errs.size === 1 ? "Fehler" : "Fehler"} offen`, c: "mid" });
    if(r.weak) r.why.push({ t: `${r.weak} von ${r.seen} Karten wackeln`, c: "mid" });
    r.lb = LERNBEGLEITER.find(b=>b.test === r.n.id) || null;
    return r;
  }).filter(r=>r.score >= 10).sort((a,b)=>b.score - a.score);
}
function wdhItem(r, i){
  const ph = PH[areaOf(r.n)];
  return `<div class="wdh-item">
    <span class="name">${i + 1}. ${esc(r.n.name)}</span>
    <span class="meta">${esc(fachOf(r.n))}${ph ? " · " + esc(ph.chip) : ""}</span>
    <span class="why">${r.why.map(w=>`<span class="badge b-${w.c}">${esc(w.t)}</span>`).join("")}</span>
    <div class="wa">
      ${r.lb ? `<button class="secondary" data-wlb="${esc(r.lb.id)}">Lernbegleiter lesen</button>` : ""}
      <button class="secondary" data-wlz="${esc(r.n.id)}">Lernzettel lesen</button>
      ${r.errs.size ? `<button class="secondary" data-werr="${esc(r.n.id)}">Fehler üben (${r.errs.size})</button>` : ""}
      ${r.seen || r.p !== null ? `<button class="secondary" data-wcard="${esc(r.n.id)}">Karten üben</button>` : ""}
    </div></div>`;
}
function bindWdhItems(L){
  app.querySelectorAll("[data-wlb]").forEach(b=>b.onclick = ()=>chapterView("lb-" + b.dataset.wlb));
  app.querySelectorAll("[data-wlz]").forEach(b=>b.onclick = ()=>chapterView("t-" + b.dataset.wlz));
  app.querySelectorAll("[data-werr]").forEach(b=>b.onclick = ()=>{ const r = L.find(x=>x.n.id === b.dataset.werr); if(!r) return; setTab("tests"); beginRun(r.n, "err", [...r.errs]); });
  app.querySelectorAll("[data-wcard]").forEach(b=>b.onclick = ()=>kartenStart({ test: b.dataset.wcard, weak: true }));
}
function wdhView(){
  currentView = "wdh"; setTab("lernen"); lFach = null; lPhase = null;
  wdh.pending = false; saveWdh();
  const L = wdhList().slice(0, 8);
  app.innerHTML = `<div class="top"><button class="link" id="back">‹ Lernen</button></div>
    <h1>Das solltest du wiederholen</h1>
    <p class="lead">${L.length ? "Hier hakt es laut deinen Tests und Karteikarten gerade am meisten. Lies das Thema nochmal durch und übe danach gezielt." : "Gerade gibt es nichts, was du wiederholen musst. Mach weiter Tests und Karteikarten, dann melde ich mich wieder."}</p>
    ${L.length ? hintHtml("wdh") : ""}
    ${L.map(wdhItem).join("")}
    <section class="subject"><h2>So entsteht die Liste</h2>
      <ul class="small"><li>Tests, deren letzter Durchgang unter 80 % lag</li><li>Fragen, die im letzten Durchgang falsch waren und noch offen sind</li><li>Karteikarten, die du mit „Nochmal“ oder öfter mit „Schwer“ bewertet hast</li></ul>
      <p class="small">Ganz oben steht, wo am meisten zusammenkommt.</p></section>
    <h2>Tipp anzeigen nach</h2>
    <div class="chipsel">${WDH_STEPS.map(s=>`<button data-we="${s}" aria-pressed="${wdh.every === s}">${s ? s + " Antworten" : "aus"}</button>`).join("")}</div>
    <p class="small">${wdh.every ? `Nach je ${wdh.every} beantworteten Fragen und Karten zeigt dir die App diese Liste. Noch ${Math.max(0, wdh.every - wdh.n)} bis zum nächsten Tipp.` : "Der Tipp ist aus. Die Liste findest du trotzdem jederzeit unter Lernen."}</p>`;
  $("#back").onclick = lernenHome;
  bindWdhItems(L); bindHints();
  app.querySelectorAll("[data-we]").forEach(b=>b.onclick = ()=>{ wdh.every = Number(b.dataset.we); wdh.n = Math.min(wdh.n, Math.max(0, wdh.every - 1)); saveWdh(); wdhView(); });
  window.scrollTo(0,0);
}
/* Kasten nach einem Test, nach einer Kartenrunde und auf der Lernen-Seite, sobald ein Tipp fällig ist */
function wdhTipHtml(){
  if(!wdh.pending) return "";
  const L = wdhList();
  if(!L.length){ wdh.pending = false; saveWdh(); return ""; }
  return `<div class="rec wdhtip" role="status"><strong>Zeit für eine Wiederholung</strong>
    <p>Du hast ${wdh.every} Fragen und Karten beantwortet. Am meisten hakt es gerade hier:</p>
    <ul class="miss">${L.slice(0, 3).map(r=>`<li>${esc(r.n.name)} <span class="small">(${esc(r.why.map(w=>w.t).join(", "))})</span></li>`).join("")}</ul>
    <button class="primary" id="wdhgo">Wiederholung ansehen</button>
    <button class="link" id="wdhlater">Später</button></div>`;
}
function bindWdhTip(){
  const g = $("#wdhgo"), l = $("#wdhlater");
  if(g) g.onclick = wdhView;
  if(l) l.onclick = ()=>{ wdh.pending = false; saveWdh(); const t = l.closest(".wdhtip"); if(t) t.remove(); };
}
function wdhStrip(){
  if(wdh.pending) return wdhTipHtml();
  const L = wdhList();
  return L.length ? `<button class="wdh-link" id="wdhopen"><span><b>Das solltest du wiederholen</b><span class="small">${L.length} ${L.length === 1 ? "Thema hakt" : "Themen haken"} gerade, ganz oben: ${esc(L[0].n.name)}</span></span><span aria-hidden="true">›</span></button>` : "";
}

/* ------------------ Anleitung (Tutorial beim ersten Start, danach über „?“) ------------------ */
const TOUR_KEY = "ml-tour", TOUR_V = 1;
let tourI = 0, tourBack = null;
function tourSeen(){ try{ return Number(localStorage.getItem(TOUR_KEY) || 0) >= TOUR_V; }catch(e){ return true; } }
function tourMark(){ try{ localStorage.setItem(TOUR_KEY, String(TOUR_V)); }catch(e){} }
function tabIcon(t){ const s = document.querySelector(`.tab[data-tab="${t}"] svg`); return s ? s.outerHTML : ""; }
function tourSteps(){
  const mobile = !!(window.matchMedia && window.matchMedia("(max-width:700px)").matches);
  const where = mobile ? "unten" : "oben";
  const keep = STANDALONE
    ? "Dein Fortschritt liegt nur auf diesem Gerät. Unter Lernen → „Fortschritt sichern oder übertragen“ sicherst du ihn oder nimmst ihn auf dein anderes Gerät mit. Den Code nur auf eigenen Geräten einfügen."
    : "Dein Fortschritt wird in deinem Claude-Konto gespeichert.";
  return [
    { t: "Willkommen in der Meister-Lernapp", h: `
      <p>Die App hat vier Bereiche. Du wechselst ${where} zwischen ihnen:</p>
      <div class="areas">
        <div class="area">${tabIcon("lernen")}<div><b>Lernen</b><br>Lernbegleiter und Lernzettel lesen, Stichwörter suchen.</div></div>
        <div class="area">${tabIcon("tests")}<div><b>Tests</b><br>Wissen prüfen, mit Erklärung zu jeder Frage.</div></div>
        <div class="area">${tabIcon("klausuren")}<div><b>Klausuren</b><br>Probeklausuren mit Zeit und Note, wie am Klausurtag.</div></div>
        <div class="area">${tabIcon("karten")}<div><b>Karteikarten</b><br>Jeden Tag kurz wiederholen. Die App plant, wann eine Karte wiederkommt.</div></div>
      </div>
      <p class="small">Die Anleitung dauert etwa eine Minute.</p>` },
    { t: "Lernen: lesen und nachschlagen", h: `
      <ul>
        <li><b>Lernbegleiter:</b> Zusammenfassungen zu den Themen aus Grundkurs, ES1 und den Präsenzphasen, dazu das Klausurtraining mit Lösungsweg. ⚠️ markiert Fehler in den Vorlagen.</li>
        <li><b>Lernzettel:</b> Zu jedem Test gibt es einen Lernzettel mit Frage, Antwort und Erklärung. Gut zum Durchlesen vor dem Test.</li>
        <li><b>Suche:</b> findet ein Stichwort in allen Inhalten, z. B. „Pinguecula“.</li>
        <li><b>Nach Fach oder nach Zeitplan:</b> Du wählst, ob du nach Fach oder nach Kursphase sortierst. Die Phase, in der du gerade bist, ist mit „jetzt“ markiert.</li>
        <li><b>Test direkt starten:</b> Aus einem Lernbegleiter oder Lernzettel startest du den passenden Test.</li>
      </ul>` },
    { t: "Tests: nach Zeitplan sortiert", h: `
      <ul>
        <li><b>Grundkurs, ES1, P1:</b> die Tests zum Stoff der jeweiligen Phase.</li>
        <li><b>ES2 · PK I:</b> das Klausurtraining für die Präsenzklausur I am 01.03.2027. Probeklausuren mit Zeit findest du im Bereich <b>Klausuren</b>.</li>
        <li><b>Fachtests:</b> alle Fragen eines Fachs gemischt, gut zum Abschluss eines Fachs.</li>
      </ul>
      <div class="tip"><b>Rechenaufgaben:</b> Erst auf Papier rechnen, dann die Zahl eintippen. Komma oder Punkt ist egal, kleine Rundungsunterschiede zählen als richtig.</div>
      <p>„‹ Pause“ merkt sich, wo du bist. Später machst du an derselben Stelle weiter.</p>` },
    { t: "So wird ein Test bewertet", h: `
      <p>Nach jedem Test siehst du dein Ergebnis in Prozent. Die Farbe zeigt, wo du stehst, auch an den Ringen in der Übersicht:</p>
      <div class="lv">
        <span class="badge b-good">ab 80 %</span><span>Sitzt. Weiter zum nächsten Thema.</span>
        <span class="badge b-mid">60–79 %</span><span>Grundlagen sind da. Die Fehler gezielt nacharbeiten.</span>
        <span class="badge b-bad">unter 60 %</span><span>Thema nochmal lesen, dann den Test wiederholen.</span>
        <span class="badge b-open">offen</span><span>Noch nicht gemacht.</span>
      </div>
      <ul>
        <li><b>Nur die Fehler wiederholen:</b> so oft, bis alle sitzen.</li>
        <li><b>Verlauf:</b> Jeder Durchgang wird gespeichert, ▲ und ▼ zeigen den Trend.</li>
        <li><b>Ergebnis kopieren:</b> in einen KI-Chat einfügen und dir die Fehler erklären lassen.</li>
        <li><b>Wiederholungs-Tipp:</b> Nach je 50 Antworten zeigt dir die App, welche Themen du selbst nochmal lesen solltest. Jederzeit unter Lernen → „Das solltest du wiederholen“.</li>
      </ul>` },
    { t: "Karteikarten: ehrlich bewerten", h: `
      <p>Alle Testfragen gibt es auch als Karten. Gib die Antwort im Kopf, tipp auf „Antwort zeigen“ und bewerte dich:</p>
      <div class="rk">
        <div class="r1"><b>Nochmal</b> wusste ich nicht. Die Karte kommt gleich in dieser Runde wieder.</div>
        <div class="r2"><b>Schwer</b> nur mit Mühe. Sie kommt bald wieder.</div>
        <div class="r3"><b>Gut</b> saß. Der Abstand wächst: 1 Tag, dann etwa das 2,5-Fache.</div>
        <div class="r4"><b>Leicht</b> sofort gewusst. Großer Sprung nach hinten.</div>
      </div>
      <p>Unter jedem Knopf steht, wann die Karte wiederkommt. Pro Tag kommen neue Karten dazu. Anzahl, Fächer und Zeitraum stellst du unter Karteikarten ein. In Präsenzphasen pausiert der Plan.</p>
      <div class="tip">Ehrlich sein lohnt sich: Wer zu oft „Gut“ drückt, sieht schwierige Karten zu selten.</div>` },
    { t: "So lernst du am besten", h: `
      <ol>
        <li>Lernbegleiter oder Lernzettel lesen</li>
        <li>Den Test dazu machen</li>
        <li>Fehler wiederholen, bis alles sitzt</li>
        <li>Jeden Tag 10–15 Minuten Karteikarten</li>
        <li>Vor der PK I: das Klausurtraining in ES2</li>
      </ol>
      <div class="tip">${esc(keep)}</div>
      <p class="small">Neue Inhalte kommen mit den Updates automatisch dazu. Diese Anleitung findest du jederzeit über das <b>?</b> oben rechts.</p>
      <button class="secondary" id="hreset" type="button" style="margin-top:4px">Alle Tipps wieder einblenden</button>` }
  ];
}
function tourShell(){
  closeTour(true);
  tourBack = document.activeElement;
  const ov = document.createElement("div");
  ov.className = "tour"; ov.id = "tour";
  ov.innerHTML = `<div class="box" role="dialog" aria-modal="true" aria-labelledby="tourh"></div>`;
  document.body.appendChild(ov);
  [app, document.querySelector(".appbar")].forEach(el=>{ if(el) el.inert = true; });
  ov.addEventListener("keydown", e=>{
    e.stopPropagation();
    if(e.key === "Escape"){ e.preventDefault(); closeTour(); }
    else if(ov.dataset.mode === "tour" && e.key === "ArrowRight"){ e.preventDefault(); tourGo(1); }
    else if(ov.dataset.mode === "tour" && e.key === "ArrowLeft"){ e.preventDefault(); tourGo(-1); }
  });
  ov.addEventListener("click", e=>{ if(e.target === ov) closeTour(); });
  return ov;
}
function openTour(i){
  tourI = Math.max(0, i || 0);
  const ov = tourShell(); ov.dataset.mode = "tour";
  let sx = null, sy = null;
  ov.addEventListener("touchstart", e=>{ const p = e.touches[0]; sx = p.clientX; sy = p.clientY; }, { passive: true });
  ov.addEventListener("touchend", e=>{ if(sx === null) return; const p = e.changedTouches[0], dx = p.clientX - sx, dy = p.clientY - sy; sx = null;
    if(Math.abs(dx) > 60 && Math.abs(dy) < 50) tourGo(dx < 0 ? 1 : -1); }, { passive: true });
  renderTour();
}
/* Erster Start: kurzer Einstieg mit drei Wegen, erklärt wird dann im richtigen Moment */
function openWelcome(){
  const ov = tourShell(); ov.dataset.mode = "welcome";
  const k = defaultArea(), chip = PH[k] ? PH[k].chip : "";
  const box = ov.querySelector(".box");
  box.innerHTML = `<h2 id="tourh" tabindex="-1">Willkommen in der Meister-Lernapp</h2>
    <p>So lernst du hier: <b>lesen → testen → Karteikarten</b>.</p>
    <p>Eine lange Anleitung gibt es nicht. Die App erklärt dir jede Funktion kurz in dem Moment, in dem du sie zum ersten Mal benutzt.</p>
    <p class="small" style="margin-bottom:4px">Womit willst du anfangen?</p>
    <button class="primary" id="w1" type="button">Ersten Test machen${chip ? ` (${esc(chip)})` : ""}</button>
    <button class="secondary" id="w2" type="button">Karteikarten ausprobieren</button>
    <button class="secondary" id="w3" type="button">Erst in Ruhe umschauen</button>
    <p class="small" style="margin-top:12px">Die ausführliche Anleitung findest du jederzeit über das <b>?</b> oben rechts.</p>`;
  box.querySelector("#w1").onclick = ()=>{ closeTour(); if(k && k !== "mix"){ area = k; saveArea(); } setTab("tests"); home(); };
  box.querySelector("#w2").onclick = ()=>{ closeTour(); kartenStart(); };
  box.querySelector("#w3").onclick = ()=>closeTour();
  const h = box.querySelector("#tourh"); if(h && h.focus) h.focus({ preventScroll: true });
}
function tourGo(d){ const n = tourSteps().length, j = tourI + d; if(j < 0) return; if(j >= n){ closeTour(); return; } tourI = j; renderTour(); }
function renderTour(){
  const ov = document.getElementById("tour"); if(!ov) return;
  const S = tourSteps(), s = S[tourI], last = tourI === S.length - 1;
  const box = ov.querySelector(".box");
  box.innerHTML = `<div class="step">Anleitung · ${tourI + 1} von ${S.length}</div>
    <h2 id="tourh" tabindex="-1">${esc(s.t)}</h2>${s.h}
    <div class="dots" aria-hidden="true">${S.map((_, k)=>`<i class="${k === tourI ? "on" : ""}"></i>`).join("")}</div>
    <div class="tnav">
      ${tourI ? `<button class="secondary" id="tprev" type="button">Zurück</button>` : `<button class="secondary" id="tskip0" type="button">Überspringen</button>`}
      <button class="primary" id="tnext" type="button">${last ? "Los geht's" : "Weiter"}</button>
    </div>
    ${tourI && !last ? `<button class="link skip" id="tskip" type="button">Anleitung schließen</button>` : ""}`;
  box.scrollTop = 0;
  const pv = box.querySelector("#tprev"); if(pv) pv.onclick = ()=>tourGo(-1);
  box.querySelectorAll("#tskip0,#tskip").forEach(b=>b.onclick = ()=>closeTour());
  box.querySelector("#tnext").onclick = ()=>tourGo(1);
  const hr = box.querySelector("#hreset"); if(hr) hr.onclick = ()=>{ hints = {}; saveHints(); hr.textContent = "Erledigt: Die Tipps erscheinen wieder"; hr.disabled = true; };
  const h = box.querySelector("#tourh"); if(h && h.focus) h.focus({ preventScroll: true });
}
function closeTour(silent){
  const ov = document.getElementById("tour"); if(!ov) return;
  ov.remove();
  [app, document.querySelector(".appbar")].forEach(el=>{ if(el) el.inert = false; });
  if(silent) return;
  tourMark();
  const hb = $("#helpbtn"), back = tourBack && document.contains(tourBack) ? tourBack : hb;
  if(back && back.focus) back.focus({ preventScroll: true });
}
function initTour(){
  const hb = $("#helpbtn"); if(hb) hb.onclick = ()=>openTour(0);
  if(!tourSeen()) setTimeout(()=>{ if(!document.getElementById("tour")) openWelcome(); }, 400);
}

/* ------------------ Klausur-Simulation ------------------ */
/* Ein Modul wie am Klausurtag: feste Zeit, keine Rückmeldung zwischendurch, am Ende Punkte und Note.
   Punkte pro Frage: q.pts, sonst offen 4, Rechnung 2, Auswahl 1. Faustregel: 1 Punkt ≈ 1 Minute. */
const NOTEN = [[96,"1,0"],[92,"1,3"],[88,"1,7"],[84,"2,0"],[81,"2,3"],[77,"2,7"],[72,"3,0"],[67,"3,3"],[58,"3,7"],[50,"4,0"],[30,"5,0"],[0,"6,0"]];
const noteOf = p => NOTEN.find(([g])=>p >= g)[1];
const noteLv = p => p >= 77 ? "good" : p >= 50 ? "mid" : "bad";
const SIM = { name: "PK I", date: "Mo 01.03.2027", mods: [
  { k: "m1", t: "8:00–9:00", min: 60, parts: [{ f: "Kontaktlinsenlehre", test: "pk1-kl", min: 60, pool: ["pk1-kl", "pk1-kl2"] }] },
  { k: "m4", t: "9:15–9:55", min: 40, parts: [{ f: "Allgemeine Optik & Instrumente", test: "pk1-ao", min: 40, pool: ["pk1-ao", "pk1-ao2"] }] },
  { k: "m3", t: "10:15–11:30", min: 75, parts: [{ f: "Werkstoffkunde", test: "pk1-wk", min: 25 }, { f: "Brillenanpassung", test: "pk1-ba", min: 25, pool: ["pk1-ba", "pk1-ba2"] }, { f: "Brillenlehre", test: "pk1-bl", min: 25, pool: ["pk1-bl", "pk1-bl2"] }] },
  { k: "m6", t: "12:45–13:30", min: 45, parts: [{ f: "BWL", test: "pk1-bwl", min: 45, pool: ["pk1-bwl", "pk1-bwl2"] }] },
  { k: "m5", t: "13:45–14:25", min: 40, parts: [{ f: "Biomedizin", test: "pk1-bm", min: 20 }, { f: "Physiologische Optik", test: "pk1-po", min: 20 }] },
  { k: "m2", t: "14:40–15:40", min: 60, parts: [{ f: "Augenglasbestimmung", test: "pk1-agb", min: 30, pool: ["pk1-agb", "pk1-agb2"] }, { f: "Mathematik", test: "pk1-ma", min: 30 }] } ] };
/* Modul-Schlüssel "m1" … oder "f:<Test-ID>" für ein einzelnes Fach mit seiner Zeit */
const simMod = k => {
  if(String(k).startsWith("f:")){ const t = k.slice(2); for(const m of SIM.mods){ const p = m.parts.find(x=>x.test === t); if(p) return { k, t: "Einzelfach", min: p.min, parts: [p] }; } return null; }
  return SIM.mods.find(m=>m.k === k);
};
/* Feste Probeklausuren: Feld kl am Test = 3 Listen von Frage-IDs, jede passt in die Zeit des Fachs */
const klOf = (test, v) => { const n = getSet(test); return n && v && n.kl && n.kl[v - 1] ? n.kl[v - 1].map(qById).filter(Boolean) : null; };
const klCount = m => Math.min(...simParts(m).map(p=>(getSet(p.test).kl || []).length));
const varName = v => v ? `Klausur ${v}` : "gemischt";
const simParts = m => m.parts.filter(p=>getSet(p.test));
const simMin = m => simParts(m).reduce((s,p)=>s + p.min, 0);
const simName = m => simParts(m).map(p=>p.f).join(" · ");
const qPts = q => q.pts || (q.type === "open" ? 4 : q.type === "num" ? 2 : 1);
const SIM_RUN = "ml-sim-run", SIM_HIST = "ml-sim";
let simRun = (()=>{ try{ return JSON.parse(localStorage.getItem(SIM_RUN) || "null"); }catch(e){ return null; } })();
let simHist = (()=>{ try{ const h = JSON.parse(localStorage.getItem(SIM_HIST) || "[]"); return Array.isArray(h) ? h : []; }catch(e){ return []; } })();
let simTimer = null;
function saveSimRun(){ try{ simRun ? localStorage.setItem(SIM_RUN, JSON.stringify(simRun)) : localStorage.removeItem(SIM_RUN); }catch(e){} }
function saveSimHist(){ try{ localStorage.setItem(SIM_HIST, JSON.stringify(simHist.slice(0, 40))); }catch(e){} }
const simLeft = ()=>simRun ? Math.max(0, simRun.end - Date.now()) : 0;
const mmss = ms => { const s = Math.ceil(ms / 1000); return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, "0")}`; };
/* Fragen für ein Fach auswählen: Teilaufgaben (Feld g) bleiben zusammen. Zuerst offene und Rechenaufgaben bis ca. ¾ der Zeit,
   dann Auswahlfragen, Rest wieder auffüllen (höchstens 10 % über der Zeit). Am Ende in der Reihenfolge des Tests. */
/* Test, zu dem eine Frage gehört (für Fehlerlisten) */
const testOf = id => { const n = TESTS.find(x=>!x.mix && x.qs.some(q=>q.id === id)); return n ? n.id : null; };
/* Fragenpool eines Fachs: der Haupttest und ggf. weitere Tests (Feld pool) */
const simPool = p => (p.pool || [p.test]).map(getSet).filter(Boolean).flatMap(n=>n.qs);
function simPick(part, budget){
  const all = simPool(part).filter(q=>["mc","num","open"].includes(q.type));
  const units = shuffle(qUnits(all)), pts = u => u.reduce((s,q)=>s + qPts(q), 0), big = u => u.some(q=>q.type !== "mc");
  /* Eine offene Frage und die Auswahlfragen zum selben Inhalt (Feld alt) kommen nicht zusammen dran */
  const twin = {}; all.forEach(q=>(q.alt || []).forEach(id=>{ (twin[q.id] = twin[q.id] || []).push(id); (twin[id] = twin[id] || []).push(q.id); }));
  const out = [], blocked = new Set(); let sum = 0;
  const add = (u, cap)=>{ if(out.includes(u) || sum + pts(u) > cap || u.some(q=>blocked.has(q.id))) return; out.push(u); sum += pts(u); u.forEach(q=>(twin[q.id] || []).forEach(id=>blocked.add(id))); };
  units.filter(big).forEach(u=>add(u, budget * 0.75));
  units.filter(u=>!big(u)).forEach(u=>add(u, budget));
  units.forEach(u=>add(u, budget * 1.1));
  return out.flat().sort((a,b)=>all.indexOf(a) - all.indexOf(b));
}
const simFin = ()=>!!simRun && (!!simRun.done || !simLeft());
function simClean(){ if(simRun && (simRun.saved || !simMod(simRun.mod))){ simRun = null; saveSimRun(); } }
function simBlock(){
  simClean();
  const last = simHist[0];
  const run = simRun && simMod(simRun.mod);
  return `<section class="simbox">
    <h2 style="margin-top:0">Probeklausuren ${SIM.name}</h2>
    <p class="small" style="margin:0">Die Probeklausuren mit Zeit und Note haben jetzt einen eigenen Bereich: <b>Klausuren</b>.</p>
    ${run ? `<p class="small" style="margin:8px 0 0"><b>Läuft:</b> ${esc(simName(run))} · ${varName(simRun.v)} · ${simFin() ? "fertig, noch nicht ausgewertet" : `noch ${mmss(simLeft())} Min`}</p>` : last ? `<p class="small" style="margin:8px 0 0">Zuletzt: ${esc(last.name)} · ${last.p} % · Note ${last.note}</p>` : ""}
    <button class="primary" id="simgo">${run ? "Simulation fortsetzen" : "Zu den Klausuren"}</button></section>`;
}
function pkDays(){ const d = Math.round((new Date(2027, 2, 1).getTime() - dayStart(Date.now())) / DAY); return d > 1 ? `noch ${d} Tage` : d === 1 ? "morgen" : d === 0 ? "heute" : "vorbei"; }
function simHome(){
  currentView = "simhome"; setTab("klausuren"); stopSimTimer(); simClean();
  const run = simRun && simMod(simRun.mod);
  const lastOf = k => simHist.find(h=>h.mod === k);
  app.innerHTML = `
    <h1>Klausuren</h1>
    <div class="pkcard"><b>${SIM.name} · ${SIM.date}</b><span class="small">${pkDays()} · erster Tag von P2 · 10 Fächer in 6 Modulen</span>
      <button class="link" id="pkinfo" type="button">Ablauf, Zeiten und Noten ›</button></div>
    <p class="lead">Probeklausuren mit Zeit und Note: pro Fach 3 feste Klausuren, „Gemischt“ stellt die Fragen jedes Mal neu zusammen.</p>
    <details class="rules" style="margin:0 0 6px"><summary>So funktionieren die Probeklausuren</summary><ol class="simrules" style="margin-top:8px">
      <li>Die Zeit läuft ab dem Start, auch wenn du die App kurz verlässt.</li>
      <li>Du kannst zwischen den Fragen springen. Lösungen gibt es erst nach der Abgabe.</li>
      <li>Offene Fragen schreibst du in Stichworten, am besten parallel auf Papier. Nach der Abgabe hakst du ehrlich ab, was du hattest.</li>
      <li>Die Note entspricht dem Notenschlüssel: 50 % = 4,0, ab 96 % = 1,0.</li>
      <li>Was du falsch hattest, landet in der Fehlerliste des Klausurtrainings.</li>
    </ol></details>
    ${run ? `<div class="simrun"><b>Läuft gerade:</b> ${esc(simName(run))} · ${varName(simRun.v)}<br><span class="small">${simFin() ? "Abgegeben oder Zeit abgelaufen, noch nicht ausgewertet." : `Restzeit ${mmss(simLeft())} Min · ${Object.keys(simRun.ans).length} von ${simRun.qs.length} beantwortet`}</span>
      <button class="primary" id="simcont">${simFin() ? "Jetzt auswerten" : "Weiterschreiben"}</button>
      <button class="secondary" id="simdrop">Simulation verwerfen</button></div>` : ""}
    <h2>Module am Klausurtag</h2>
    ${SIM.mods.map(m=>simCard(m, m.t + " · " + simName(m), simParts(m).length > 1 ? simParts(m).map(p=>`${p.f} ${p.min}`).join(" · ") : "")).join("")}
    <h2>Einzelne Fächer</h2>
    <p class="small" style="margin-top:0">Ein Fach allein, mit der Zeit, die es am Klausurtag ungefähr hat.</p>
    ${SIM.mods.flatMap(m=>m.parts).filter(p=>getSet(p.test)).map(p=>simCard(simMod("f:" + p.test), p.f, "")).join("")}
    <h2>Klausurtraining nach Fach</h2>
    <p class="small" style="margin-top:0">Ohne Zeitdruck üben, mit Lösung nach jeder Frage.</p>
    ${TESTS.filter(n=>!n.mix && /^pk1-/.test(n.id)).map(n=>{ const r = store[n.id], oe = openErrs(n.id).length;
      return `<button class="item" data-kt="${n.id}"><span class="t"><span class="name">${esc(n.name.replace(/^Klausurtraining PK I: /, ""))}</span><span class="meta">${n.qs.length} Fragen${oe ? ` · ${oe} Fehler offen` : ""}</span></span>${r ? `<span class="badge b-${level(pct(r))}">${pct(r)} %</span>` : `<span class="badge b-open">offen</span>`}</button>`; }).join("")}
    ${simHist.length ? `<h2>Bisherige Probeklausuren</h2><div class="simhist">${simHist.slice(0, 8).map(h=>`<div class="frow"><span><b>${esc(h.name)}</b><br><span class="small">${fmtDate(h.at)} · ${h.pts} von ${h.max} Punkten · ${h.used} Min</span></span><span class="badge b-${noteLv(h.p)}">${h.p} % · ${h.note}</span></div>`).join("")}</div>` : ""}`;
  $("#pkinfo").onclick = ()=>chapterView("lb-pk1-ueberblick");
  app.querySelectorAll("[data-kt]").forEach(b=>b.onclick = ()=>{ backTo = simHome; start(b.dataset.kt); });
  app.querySelectorAll("[data-sim]").forEach(b=>b.onclick = ()=>simStart(b.dataset.sim, +b.dataset.v));
  if(run){ $("#simcont").onclick = ()=>simFin() ? simGrade(!simRun.done) : simQ(); armed($("#simdrop"), "Wirklich verwerfen? Nochmal tippen", ()=>{ simRun = null; saveSimRun(); simHome(); }); }
  window.scrollTo(0,0);
}
function simCard(m, title, sub){
  if(!m || !simParts(m).length) return "";
  const n = klCount(m), busy = !!simRun, last = v => simHist.find(h=>h.mod === m.k && (h.v || 0) === v);
  const chip = v => { const h = last(v); return `<button data-sim="${m.k}" data-v="${v}" ${busy || (v && v > n) ? "disabled" : ""}>${v ? `Klausur ${v}` : "Gemischt"}${h ? ` <span class="n">· ${h.note}</span>` : ""}</button>`; };
  return `<div class="simmod"><b>${esc(title)}</b><span class="small">${simMin(m)} Min${sub ? " · " + esc(sub) : ""}</span>
    <div class="chipsel">${[1,2,3].map(chip).join("")}${chip(0)}</div></div>`;
}
function simStart(k, v){
  const m = simMod(k); if(!m) return;
  const qs = [];
  simParts(m).forEach((p, pi)=>(klOf(p.test, v) || simPick(p, p.min)).forEach(q=>qs.push({ id: q.id, t: testOf(q.id) || p.test, pi })));
  const ord = {};
  qs.forEach(x=>{ const q = qById(x.id); if(q.type === "mc") ord[x.id] = shuffle(q.o.map((_, j)=>j)); });
  simRun = { mod: k, v: v || 0, qs, ord, ans: {}, kp: {}, i: 0, start: Date.now(), end: Date.now() + simMin(m) * 60000 };
  saveSimRun(); simQ();
}
function stopSimTimer(){ if(simTimer){ clearInterval(simTimer); simTimer = null; } }
function simTick(){
  if(currentView !== "sim" || !simRun){ stopSimTimer(); return; }
  const el = $("#simclock"), left = simLeft();
  if(el){ el.textContent = mmss(left); el.classList.toggle("low", left < 5 * 60000); }
  if(!left){ stopSimTimer(); simGrade(true); }
}
function simQ(){
  if(!simRun) return simHome();
  if(simFin()) return simGrade(!simRun.done);
  currentView = "sim"; setTab("klausuren");
  const m = simMod(simRun.mod), parts = simParts(m), x = simRun.qs[simRun.i], q = qById(x.id), a = simRun.ans[x.id];
  let body;
  if(q.type === "mc") body = `<div class="opts" role="group" aria-label="Antwortmöglichkeiten">${simRun.ord[x.id].map(j=>`<button class="opt" data-j="${j}" aria-pressed="${a === j}">${esc(q.o[j])}</button>`).join("")}</div>`;
  else if(q.type === "num") body = `<label class="num"><input id="simin" inputmode="decimal" autocomplete="off" placeholder="Ergebnis" aria-label="Ergebnis in ${esc(q.unit)}" value="${a == null ? "" : esc(a)}"><span class="unit">${esc(q.unit)}</span></label><p class="hint">Rechenweg auf Papier, hier nur das Ergebnis.</p>`;
  else body = `<textarea id="simin" class="otxt" placeholder="Deine Antwort in Stichworten" aria-label="Deine Antwort">${a == null ? "" : esc(a)}</textarea><p class="hint">Stichworte reichen, gern auch auf Papier. Nach der Abgabe vergleichst du mit der Lösung.</p>`;
  const n = simRun.qs.length, last = simRun.i === n - 1;
  app.innerHTML = `
    <div class="simbar"><button class="link" id="back">‹ Pause</button><span class="simclock" id="simclock" aria-label="Restzeit">${mmss(simLeft())}</span><span class="count">Frage ${simRun.i + 1} von ${n}</span></div>
    <div class="bar"><i style="width:${Object.keys(simRun.ans).length / n * 100}%"></i></div>
    <div class="qtitle">${esc(parts[x.pi] ? parts[x.pi].f : "")} · ${qPts(q)} ${qPts(q) === 1 ? "Punkt" : "Punkte"}</div>
    <p class="q">${esc(q.q)}</p>
    ${body}
    <div class="simnav"><button class="secondary" id="simprev" ${simRun.i ? "" : "disabled"}>‹ Zurück</button><button class="primary" id="simnext">${last ? "Zur Übersicht" : "Weiter ›"}</button></div>
    <details class="rules" ${last ? "open" : ""}><summary>Alle Fragen (${Object.keys(simRun.ans).length} von ${n} beantwortet)</summary>
      <div class="qgrid">${simRun.qs.map((y, j)=>`<button data-qi="${j}" class="${simRun.ans[y.id] != null && simRun.ans[y.id] !== "" ? "done" : ""}${j === simRun.i ? " cur" : ""}" aria-label="Frage ${j + 1}">${j + 1}</button>`).join("")}</div></details>
    <button class="secondary" id="simsubmit">Abgeben und auswerten</button>`;
  const store1 = v=>{ if(v === "" || v == null) delete simRun.ans[x.id]; else simRun.ans[x.id] = v; saveSimRun(); };
  if(q.type === "mc") app.querySelectorAll(".opt").forEach(b=>b.onclick = ()=>{ app.querySelectorAll(".opt").forEach(y=>y.setAttribute("aria-pressed", "false")); b.setAttribute("aria-pressed", "true"); store1(+b.dataset.j); });
  else { const inp = $("#simin"); inp.addEventListener("input", ()=>store1(inp.value.trim() ? inp.value : "")); }
  const go = j=>{ simRun.i = j; saveSimRun(); simQ(); };
  $("#back").onclick = simHome;
  $("#simprev").onclick = ()=>go(simRun.i - 1);
  $("#simnext").onclick = ()=>last ? (app.querySelector("details.rules").open = true) : go(simRun.i + 1);
  app.querySelectorAll("[data-qi]").forEach(b=>b.onclick = ()=>go(+b.dataset.qi));
  const open = n - Object.keys(simRun.ans).length;
  armed($("#simsubmit"), open ? `${open} ${open === 1 ? "Frage" : "Fragen"} offen. Trotzdem abgeben? Nochmal tippen` : "Wirklich abgeben? Nochmal tippen", ()=>simGrade());
  stopSimTimer(); simTimer = setInterval(simTick, 1000);
  window.scrollTo(0,0);
}
/* Nach der Abgabe: offene Fragen selbst bewerten */
function simGrade(timeUp){
  stopSimTimer();
  if(!simRun) return simHome();
  if(!simRun.done){ simRun.done = Math.min(Date.now(), simRun.end); saveSimRun(); }
  const open = simRun.qs.map((x, j)=>({ x, j, q: qById(x.id) })).filter(o=>o.q.type === "open");
  if(!open.length) return simResult();
  currentView = "simgrade"; setTab("klausuren");
  app.innerHTML = `
    <div class="top"><span class="count">${timeUp ? "Die Zeit ist um." : "Abgegeben."}</span></div>
    <h1>Offene Fragen bewerten</h1>
    <p class="lead">Vergleich deine Antwort mit der Lösung und hake ehrlich ab, was du hattest. Danach rechnet die App Punkte und Note aus.</p>
    ${open.map(o=>`<div class="simgq"><div class="qtitle">Frage ${o.j + 1} · ${qPts(o.q)} Punkte</div><p class="q">${esc(o.q.q)}</p>
      <div class="yours"><span class="small">Deine Antwort</span><div>${simRun.ans[o.x.id] ? esc(simRun.ans[o.x.id]).replace(/\n/g, "<br>") : "<i>keine Antwort, oder auf Papier</i>"}</div></div>
      ${kpHtml(o.q, o.x.id + ":")}</div>`).join("")}
    <button class="primary" id="simeval">Auswerten</button>`;
  app.querySelectorAll(".kp input").forEach(b=>{ const [id, j] = b.dataset.kp.split(":"); b.checked = (simRun.kp[id] || []).includes(+j); b.onchange = ()=>{ const s = new Set(simRun.kp[id] || []); b.checked ? s.add(+j) : s.delete(+j); simRun.kp[id] = [...s]; saveSimRun(); }; });
  $("#simeval").onclick = simResult;
  window.scrollTo(0,0);
}
function simScore(x){
  const q = qById(x.id), max = qPts(q), a = simRun.ans[x.id];
  if(q.type === "mc") return a === q.a ? max : 0;
  if(q.type === "num") return a != null && numOk(q, a) ? max : 0;
  return Math.round((simRun.kp[x.id] || []).length / q.kp.length * max * 2) / 2;
}
function simResult(){
  stopSimTimer();
  if(!simRun) return simHome();
  currentView = "simresult"; setTab("klausuren");
  const m = simMod(simRun.mod), parts = simParts(m);
  const rows = parts.map((p, pi)=>{ const xs = simRun.qs.filter(x=>x.pi === pi); const pts = xs.reduce((s,x)=>s + simScore(x), 0), max = xs.reduce((s,x)=>s + qPts(qById(x.id)), 0); return { f: p.f, test: p.test, pts, max, p: max ? Math.round(pts / max * 100) : 0 }; });
  const pts = rows.reduce((s,r)=>s + r.pts, 0), max = rows.reduce((s,r)=>s + r.max, 0), p = max ? Math.round(pts / max * 100) : 0;
  const used = Math.max(1, Math.round(((simRun.done || Date.now()) - simRun.start) / 60000));
  const miss = simRun.qs.filter(x=>simScore(x) < qPts(qById(x.id)));
  if(!simRun.saved){
    simHist.unshift({ at: Date.now(), mod: m.k, v: simRun.v || 0, name: simName(m) + " · " + varName(simRun.v), pts, max, p, note: noteOf(p), used, parts: rows.map(r=>({ f: r.f, pts: r.pts, max: r.max })) });
    saveSimHist();
    miss.filter(x=>simRun.ans[x.id] != null || (simRun.kp[x.id] || []).length).forEach(x=>{ const e = errs[x.t] && errs[x.t].ids ? errs[x.t] : { ids: [] }; if(!e.ids.includes(x.id)) e.ids.push(x.id); e.at = Date.now(); errs[x.t] = e; });
    save(); if(typeof wdhCount === "function") wdhCount(simRun.qs.length);
    simRun.saved = true; saveSimRun();
  }
  const fmt = v => String(v).replace(".", ",");
  app.innerHTML = `
    <div class="top"><button class="link" id="back">‹ Klausuren</button></div>
    <div class="qtitle">Klausur-Simulation ${SIM.name} · ${esc(simName(m))} · ${varName(simRun.v)}</div>
    <div class="score" style="color:var(--${noteLv(p)})">Note ${noteOf(p)}</div>
    <p>${fmt(pts)} von ${max} Punkten (${p} %) · ${used} von ${simMin(m)} Minuten gebraucht</p>
    ${rows.length > 1 ? `<div class="simtab">${rows.map(r=>`<div class="frow"><span><b>${esc(r.f)}</b><br><span class="small">${fmt(r.pts)} von ${r.max} Punkten</span></span><span class="badge b-${noteLv(r.p)}">${r.p} % · ${noteOf(r.p)}</span></div>`).join("")}</div>` : ""}
    <div class="rec"><strong>${miss.length ? `${miss.length} ${miss.length === 1 ? "Frage brachte" : "Fragen brachten"} nicht die volle Punktzahl. Was du beantwortet hast, steht jetzt in der Fehlerliste des jeweiligen Tests.` : "Alles richtig. Stark!"}</strong></div>
    ${miss.length ? `<h2>Lösungen zu deinen Fehlern</h2>${miss.map(x=>{ const q = qById(x.id); const a = simRun.ans[x.id];
      const yours = q.type === "mc" ? (a == null ? "keine Antwort" : q.o[a]) : q.type === "num" ? (a == null ? "keine Antwort" : a + " " + q.unit) : `${fmt(simScore(x))} von ${qPts(q)} Punkten`;
      return `<div class="qa"><div class="qq">${esc(q.q)}</div><div class="small">Deine Antwort: ${esc(yours)}</div><div class="aa">${answerHtml(q)}</div><div class="ee">${esc(q.e)}</div></div>`; }).join("")}` : ""}
    <button class="primary" id="simagain">Nächste Probeklausur wählen</button>`;
  $("#back").onclick = ()=>{ simRun = null; saveSimRun(); simHome(); };
  $("#simagain").onclick = ()=>{ simRun = null; saveSimRun(); simHome(); };
  window.scrollTo(0,0);
}

/* ------------------ Grading nach Efron: eigene Schemazeichnungen, Beispiele und Doku-Training ------------------ */
/* Die Bilder sind vereinfachte, selbst gezeichnete Schemata (SVG), keine Kopie der Efron-Tafeln. */
function gRng(seed){ let a = seed >>> 0; return ()=>{ a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
let gUid = 0;
const gMix = (a, b, t)=>{ const h = s=>[1,3,5].map(i=>parseInt(s.slice(i, i + 2), 16)); const A = h(a), B = h(b); return "#" + A.map((v,i)=>Math.round(v + (B[i] - v) * Math.max(0, Math.min(1, t))).toString(16).padStart(2, "0")).join(""); };
const gF = v => v.toFixed(1);
const EYE = { cx: 120, cy: 75, ri: 36 };
/* Augenausschnitt: Lidhaut, Lidspalte (Clip), Sklera; inner() malt in die Lidspalte, top() darüber */
function gEye(id, sclera, inner, top, irisCol){
  return `<svg viewBox="0 0 240 150" xmlns="http://www.w3.org/2000/svg" role="img">
    <defs><clipPath id="c${id}"><path d="M8,75 Q120,-12 232,75 Q120,160 8,75Z"/></clipPath>
      <radialGradient id="i${id}"><stop offset="0" stop-color="${irisCol || "#6b8fa8"}"/><stop offset="1" stop-color="${gMix(irisCol || "#6b8fa8", "#1d2b36", .55)}"/></radialGradient></defs>
    <rect width="240" height="150" fill="#e6c2a3"/>
    <g clip-path="url(#c${id})"><rect width="240" height="150" fill="${sclera}"/>${inner || ""}
      <circle cx="${EYE.cx}" cy="${EYE.cy}" r="${EYE.ri}" fill="url(#i${id})" stroke="#6e5a4c" stroke-width="1.6"/>
      <circle cx="${EYE.cx}" cy="${EYE.cy}" r="13" fill="#111"/>${top || ""}
      <ellipse cx="${EYE.cx + 12}" cy="${EYE.cy - 14}" rx="6" ry="3.5" fill="#fff" opacity=".75"/></g>
    <path d="M8,75 Q120,-12 232,75" fill="none" stroke="#b88a6b" stroke-width="3"/><path d="M8,75 Q120,160 232,75" fill="none" stroke="#c99878" stroke-width="2"/></svg>`;
}
/* geschlängelte Linie von (x,y) Richtung (tx,ty) */
function gVessel(r, x, y, tx, ty, steps, wig){
  let d = `M${gF(x)},${gF(y)}`;
  for(let i = 1; i <= steps; i++){ const t = i / steps; d += ` L${gF(x + (tx - x) * t + (r() - .5) * wig)},${gF(y + (ty - y) * t + (r() - .5) * wig)}`; }
  return d;
}
function gBulbar(g, seed){
  const r = gRng(seed), n = Math.round(5 + g * 7); let v = "";
  for(let i = 0; i < n; i++){
    const left = r() < .5, x = left ? 10 + r() * 40 : 190 + r() * 40, y = 40 + r() * 70;
    const ang = Math.atan2(y - EYE.cy, x - EYE.cx), stop = EYE.ri + 6 + r() * 10;
    const tx = EYE.cx + Math.cos(ang) * stop, ty = EYE.cy + Math.sin(ang) * stop * .8;
    const w = .45 + g * .32 + r() * .35, col = `hsl(${356 - g * 2},${50 + g * 9}%,${64 - g * 7}%)`;
    v += `<path d="${gVessel(r, x, y, tx, ty, 6, 6)}" stroke="${col}" stroke-width="${gF(w)}" fill="none" opacity="${gF(.4 + g * .13)}" stroke-linecap="round"/>`;
    if(g > 1 && r() < .6){ const bx = x + (tx - x) * .5, by = y + (ty - y) * .5; v += `<path d="${gVessel(r, bx, by, bx + (r() - .5) * 30, by + (r() - .5) * 26, 3, 4)}" stroke="${col}" stroke-width="${gF(w * .6)}" fill="none" opacity="${gF(.35 + g * .1)}"/>`; }
  }
  return gEye(++gUid, gMix("#f7f3ec", "#eea59a", g / 4 * .75), v);
}
function gLimbal(g, seed){
  const r = gRng(seed); let v = `<circle cx="${EYE.cx}" cy="${EYE.cy}" r="${EYE.ri + 4}" fill="none" stroke="#d9534f" stroke-width="${gF(4 + g * 1.5)}" opacity="${gF(g * .13)}"/>`;
  const n = Math.round(8 + g * 16);
  for(let i = 0; i < n; i++){ const a = r() * Math.PI * 2, l = 2 + g * 2.6 + r() * 3, r0 = EYE.ri + 1;
    v += `<path d="${gVessel(r, EYE.cx + Math.cos(a) * (r0 + l), EYE.cy + Math.sin(a) * (r0 + l), EYE.cx + Math.cos(a) * r0, EYE.cy + Math.sin(a) * r0, 3, 1.5)}" stroke="#c9302c" stroke-width="${gF(.4 + g * .22)}" fill="none" opacity="${gF(.35 + g * .14)}"/>`; }
  for(let i = 0; i < 6; i++){ const x = r() < .5 ? 15 + r() * 30 : 195 + r() * 30, y = 50 + r() * 50; v += `<path d="${gVessel(r, x, y, EYE.cx + (x < 120 ? -60 : 60), y, 4, 5)}" stroke="#e48b86" stroke-width=".6" fill="none" opacity=".5"/>`; }
  return gEye(++gUid, "#f6f1ea", v);
}
function gStain(g, seed){
  const r = gRng(seed), n = Math.round(2.2 * g * g * g + 2 * g); let v = "";
  for(let i = 0; i < n; i++){ let a = r() * Math.PI * 2, d = Math.sqrt(r()) * (EYE.ri - 3); const x = EYE.cx + Math.cos(a) * d, y = EYE.cy + Math.abs(Math.sin(a)) * d * (r() < .7 ? 1 : -1);
    v += `<circle cx="${gF(x)}" cy="${gF(y)}" r="${gF(.7 + r() * .9)}" fill="#b8ff5e" opacity=".9"/>`; }
  if(g > 2.6){ for(let i = 0; i < Math.round((g - 2.5) * 2); i++){ v += `<ellipse cx="${gF(EYE.cx - 12 + r() * 24)}" cy="${gF(EYE.cy + 10 + r() * 14)}" rx="${gF(5 + r() * 6)}" ry="${gF(3 + r() * 3)}" fill="#b8ff5e" opacity=".45"/>`; } }
  const id = ++gUid;
  return `<svg viewBox="0 0 240 150" xmlns="http://www.w3.org/2000/svg" role="img"><defs><clipPath id="c${id}"><path d="M8,75 Q120,-12 232,75 Q120,160 8,75Z"/></clipPath></defs>
    <rect width="240" height="150" fill="#0a1226"/><g clip-path="url(#c${id})"><rect width="240" height="150" fill="#11214a"/>
    <circle cx="${EYE.cx}" cy="${EYE.cy}" r="${EYE.ri}" fill="#1c3a7a" stroke="#2c4f9c" stroke-width="1.5"/><circle cx="${EYE.cx}" cy="${EYE.cy}" r="13" fill="#0b1633"/>${v}</g>
    <path d="M8,75 Q120,-12 232,75" fill="none" stroke="#1b2a52" stroke-width="3"/></svg>`;
}
function gNeo(g, seed){
  const r = gRng(seed), n = Math.round(g * 5); let v = `<circle cx="${EYE.cx}" cy="${EYE.cy}" r="${EYE.ri + 3}" fill="none" stroke="#e07a74" stroke-width="5" opacity="${gF(.1 + g * .06)}"/>`;
  for(let i = 0; i < n; i++){ const a = -Math.PI / 2 + (r() - .5) * 2.4, depth = 2 + g * 3.2 + r() * g * 1.5, r0 = EYE.ri + 3, r1 = EYE.ri - depth;
    const p = (rr, da)=>`${gF(EYE.cx + Math.cos(a + da) * rr)},${gF(EYE.cy + Math.sin(a + da) * rr)}`;
    v += `<path d="M${p(r0, -.03)} Q${p((r0 + r1) / 2, -.05)} ${p(r1, 0)} Q${p((r0 + r1) / 2, .05)} ${p(r0, .03)}" stroke="#c0392b" stroke-width="${gF(.5 + g * .15)}" fill="none" opacity=".85"/>`; }
  return gEye(++gUid, "#f6f1ea", "", v);
}
function gPapil(g, seed){
  const r = gRng(seed), size = [0, 1.2, 2.2, 3.6, 6][Math.round(g)] * (0.85 + (g % 1) * .3), base = gMix("#f2c4b8", "#d8574f", g / 4 * .8); let v = "";
  if(g < 1.8){ for(let i = 0; i < 9; i++){ const y = 30 + i * 10 + r() * 4; v += `<path d="${gVessel(r, 25, y, 215, y + (r() - .5) * 10, 8, 3)}" stroke="#c0605a" stroke-width=".7" fill="none" opacity="${gF(.6 - g * .25)}"/>`; } }
  if(size > 0){ const step = size * 2.3 + 1; for(let y = 28; y < 122; y += step) for(let x = 26 + ((y / step) % 2) * step / 2; x < 214; x += step){
    const s = size * (.75 + r() * .5); v += `<circle cx="${gF(x + (r() - .5) * step * .3)}" cy="${gF(y + (r() - .5) * step * .3)}" r="${gF(s)}" fill="${gMix(base, "#fbe0da", .35)}" stroke="${gMix(base, "#7a1f1a", .45)}" stroke-width="${gF(.3 + g * .12)}"/>`; } }
  return `<svg viewBox="0 0 240 150" xmlns="http://www.w3.org/2000/svg" role="img"><rect width="240" height="150" fill="#e6c2a3"/>
    <rect x="18" y="18" width="204" height="110" rx="26" fill="${base}"/>${v}
    <path d="M20,128 Q120,140 220,128" stroke="#7a5642" stroke-width="3" fill="none"/>${Array.from({length: 14}, (_, i)=>`<path d="M${30 + i * 13},130 q2,9 6,14" stroke="#3b2a20" stroke-width="1.4" fill="none"/>`).join("")}</svg>`;
}
function gBleph(g, seed){
  const r = gRng(seed), th = 4 + g * 1.6, red = gMix("#d9a58e", "#c9413a", g / 4); let v = "";
  for(let i = 0; i < 22; i++){ const x = 14 + i * 9.8 + r() * 3; v += `<path d="M${gF(x)},${gF(78 + th)} q${gF(-3 + r() * 6)},20 ${gF(2 + r() * 6)},${gF(38 + r() * 10)}" stroke="#2b1d16" stroke-width="1.5" fill="none"/>`;
    if(r() < g / 4.5){ v += `<ellipse cx="${gF(x + 1)}" cy="${gF(80 + th + r() * 10)}" rx="${gF(1.5 + g * .6)}" ry="${gF(1.2 + g * .4)}" fill="#e9d27a" stroke="#b39a3e" stroke-width=".5"/>`; } }
  return `<svg viewBox="0 0 240 150" xmlns="http://www.w3.org/2000/svg" role="img"><rect width="240" height="150" fill="#f3eee8"/>
    <rect y="0" width="240" height="${gF(70 - g * 1.5)}" fill="${gMix("#e6c2a3", "#e2a08c", g / 4 * .6)}"/>
    <rect y="${gF(70 - g * 1.5)}" width="240" height="${gF(8 + g * 1.5 + th)}" fill="${red}"/>${v}
    <rect y="125" width="240" height="25" fill="#f7f3ec"/></svg>`;
}
function gCysts(g, seed){
  const r = gRng(seed), n = Math.round(2.5 * g * g * g + 3 * g), id = ++gUid; let v = "";
  for(let i = 0; i < n; i++){ const a = r() * Math.PI * 2, d = Math.sqrt(r()) * 52, x = 120 + Math.cos(a) * d, y = 75 + Math.sin(a) * d * .8;
    v += `<circle cx="${gF(x)}" cy="${gF(y)}" r="1.3" fill="#fff6d8"/><circle cx="${gF(x + .7)}" cy="${gF(y + .7)}" r="1.3" fill="#5a2a10" opacity=".55"/>`; }
  return `<svg viewBox="0 0 240 150" xmlns="http://www.w3.org/2000/svg" role="img"><defs><radialGradient id="r${id}"><stop offset="0" stop-color="#e08a3c"/><stop offset=".8" stop-color="#9c4a1a"/><stop offset="1" stop-color="#2a1208"/></radialGradient></defs>
    <rect width="240" height="150" fill="#120a06"/><ellipse cx="120" cy="75" rx="70" ry="58" fill="url(#r${id})"/>${v}</svg>`;
}
function gPoly(g, seed){
  const r = gRng(seed), s = 11, vary = g * .14; let v = "";
  for(let row = -1; row < 13; row++) for(let col = -1; col < 18; col++){
    const cx = col * s * 1.5 + 6, cy = row * s * 1.732 + (col % 2 ? s * .866 : 0);
    const k = 1 + g * .04 + (r() - .5) * 2 * vary + (r() < g * .04 ? .7 : 0), jx = (r() - .5) * g * 2.2, jy = (r() - .5) * g * 2.2;
    const pts = Array.from({length: 6}, (_, i)=>{ const a = Math.PI / 3 * i + (r() - .5) * vary * .6; return `${gF(cx + jx + Math.cos(a) * s * k)},${gF(cy + jy + Math.sin(a) * s * k)}`; }).join(" ");
    v += `<polygon points="${pts}" fill="#d9d4cc" stroke="#3d3a36" stroke-width="1.1"/>`; }
  return `<svg viewBox="0 0 240 150" xmlns="http://www.w3.org/2000/svg" role="img"><rect width="240" height="150" fill="#d9d4cc"/>${v}</svg>`;
}
const GRADES = ["normal", "sehr gering", "gering", "mäßig", "schwer"];
const GRADING = [
  { k: "bul", t: "Bindehautrötung (bulbär)", draw: gBulbar, view: "Diffuse Beleuchtung, geringe Vergrößerung", look: "Anzahl und Dicke der Gefäße, Farbe der Sklera", cause: "Reizung, Trockenheit, Sauerstoffmangel, Pflegemittel, Allergie, Infektion",
    st: ["wenige feine Gefäße, Sklera weiß", "etwas mehr Gefäße, Sklera noch weiß", "deutlich mehr und dickere Gefäße, Sklera leicht rosa", "viele dicke Gefäße, Sklera rosa", "dichtes Gefäßnetz, Sklera rot"], ort: ["temporal", "nasal"] },
  { k: "lim", t: "Limbusrötung", draw: gLimbal, view: "Diffuse oder direkte Beleuchtung, mittlere Vergrößerung", look: "Rötung und Gefäße direkt am Limbus, ringsum oder in einem Bereich", cause: "Sauerstoffmangel, mechanische Reizung durch die Linse, Entzündung",
    st: ["kaum Gefäße am Limbus", "einzelne feine Gefäße", "schmaler roter Saum", "deutlicher roter Ring", "breiter, kräftig roter Ring"], ort: ["oben", "unten", "ringsum"] },
  { k: "sta", t: "Hornhautstippung (Staining)", draw: gStain, view: "Fluoreszein, Kobaltblaufilter, Gelbfilter", look: "Anzahl, Größe und Ausdehnung der grünen Punkte, ob sie zusammenfließen", cause: "Austrocknung, Pflegemittel, mechanische Reizung, Sauerstoffmangel",
    st: ["keine Stippen", "einzelne Pünktchen", "mehrere Pünktchen in einem Bereich", "viele Punkte, teils zusammenfließend", "großflächig, zusammenfließend"], ort: ["unten", "zentral", "oben"] },
  { k: "neo", t: "Hornhaut-Neovaskularisation", draw: gNeo, view: "Direkte Beleuchtung oder Grünfilter, mittlere Vergrößerung", look: "Wie weit und wie viele Gefäße vom Limbus in die Hornhaut wachsen", cause: "Chronischer Sauerstoffmangel, Schlafen mit Linse, chronische Reizung",
    st: ["keine Gefäße in der Hornhaut", "einzelne Gefäßschlingen knapp über dem Limbus", "mehrere Gefäße, etwas weiter hinein", "viele Gefäße, deutlich in die Hornhaut", "dichte Gefäße weit in die Hornhaut"], ort: ["oben", "unten"] },
  { k: "pap", t: "Papilläre Konjunktivitis (Lidinnenseite)", draw: gPapil, view: "Oberlid ektropionieren, diffuse Beleuchtung, ggf. Fluoreszein", look: "Rötung der tarsalen Bindehaut und Größe der Papillen", cause: "Ablagerungen auf der Linse, mechanische Reizung, Allergie",
    st: ["glatt, feine Gefäße sichtbar", "samtige Oberfläche, Gefäße noch sichtbar", "kleine Papillen, Gefäße verdeckt", "deutliche Papillen, Fläche gerötet", "große Papillen (Riesenpapillen), stark gerötet"], ort: ["Oberlid"] },
  { k: "ble", t: "Blepharitis (Lidrand)", draw: gBleph, view: "Diffuse Beleuchtung, geringe bis mittlere Vergrößerung", look: "Rötung und Schwellung des Lidrands, Krusten und Schuppen an den Wimpern", cause: "Bakterien, Meibom-Drüsen-Dysfunktion, Hauterkrankungen, Kosmetik",
    st: ["Lidrand unauffällig", "leicht gerötet, einzelne Schüppchen", "gerötet, mehrere Krusten", "geschwollen, viele Krusten", "stark geschwollen und gerötet, Wimpern verklebt"], ort: ["Oberlid"] },
  { k: "mik", t: "Epitheliale Mikrozysten", draw: gCysts, view: "Retroillumination, hohe Vergrößerung", look: "Anzahl der kleinen Pünktchen im Epithel", cause: "Chronischer Sauerstoffmangel, oft bei Tragen über Nacht",
    st: ["keine oder ganz vereinzelt", "wenige Mikrozysten", "einige Mikrozysten", "viele Mikrozysten", "sehr viele, dicht gestreut"], ort: ["zentral"] },
  { k: "pol", t: "Endothel-Polymegethismus", draw: gPoly, view: "Spiegelnde Reflexion, hohe Vergrößerung", look: "Wie stark sich Größe und Form der Endothelzellen unterscheiden", cause: "Langjähriger Sauerstoffmangel, CO₂-Stau unter der Linse",
    st: ["gleich große Sechsecke", "leichte Größenunterschiede", "deutliche Größenunterschiede", "stark unterschiedliche Zellen", "sehr unregelmäßiges Mosaik"], ort: ["zentral"] },
];
const gAct = g => g < 1.5 ? "keine Maßnahme" : g < 2.5 ? "Verlauf kontrollieren, Ursache klären" : "Handlungsbedarf: Tragepause bzw. Linse, Material oder Pflege ändern, ggf. Augenarzt";
const gWord = g => GRADES[Math.min(4, Math.round(g))];
let gTrain = { n: 0, ok: 0, cur: null };
function gradingView(){
  currentView = "grading"; setTab("lernen");
  app.innerHTML = `<div class="top"><button class="link" id="back">‹ Kontaktlinsenlehre</button></div>
    <div class="qtitle">Kontaktlinsenlehre · Grading</div>
    <h1>Grading nach Efron</h1>
    <p class="lead">Befunde in 5 Stufen von 0 bis 4 einstufen. Die Bilder sind vereinfachte, selbst gezeichnete Übungsbilder. Für die echte Dokumentation nimmst du die Efron-Tafel.</p>
    <div class="glegend">${GRADES.map((w,i)=>`<span><b>${i}</b> ${w}</span>`).join("")}</div>
    <div class="tipbox"><b>So dokumentierst du richtig</b><ol style="margin:6px 0 0;padding-left:20px">
      <li>Skala nennen: Efron.</li><li>Auge (R/L) und Ort, z. B. temporal, oben, Oberlid.</li><li>Grad mit einer Nachkommastelle, z. B. 1,8. Feine Stufen zeigen Veränderungen früh.</li>
      <li>Normalbefunde auch dokumentieren, mit Datum, Linse und Tragezeit.</li><li>Bewerten: bis 1 normal, um 2 Verlauf kontrollieren, ab 3 handeln.</li></ol></div>
    <button class="primary" id="gtrain">Training: Bilder graden und dokumentieren</button>
    ${GRADING.map(b=>`<section class="gcard"><h2>${esc(b.t)}</h2>
      <div class="gstrip">${[0,1,2,3,4].map(i=>`<figure>${b.draw(i, 1000 + i)}<figcaption><b>${i}</b> ${esc(b.st[i])}</figcaption></figure>`).join("")}</div>
      <p class="small"><b>Untersuchung:</b> ${esc(b.view)}<br><b>Worauf achten:</b> ${esc(b.look)}<br><b>Typische Ursachen:</b> ${esc(b.cause)}</p></section>`).join("")}`;
  $("#back").onclick = ()=>fachView("Kontaktlinsenlehre");
  $("#gtrain").onclick = ()=>{ gTrain = { n: 0, ok: 0, cur: null }; gradingTrain(); };
  window.scrollTo(0,0);
}
function gradingTrain(){
  currentView = "gtrain"; setTab("lernen");
  const b = GRADING[Math.floor(Math.random() * GRADING.length)], g = Math.round(Math.random() * 40) / 10, seed = Math.floor(Math.random() * 1e9);
  const eye = Math.random() < .5 ? "R" : "L", ort = b.ort[Math.floor(Math.random() * b.ort.length)];
  gTrain.cur = { k: b.k, g, seed, eye, ort };
  const steps = [0, .5, 1, 1.5, 2, 2.5, 3, 3.5, 4];
  app.innerHTML = `<div class="top"><button class="link" id="back">‹ Grading</button><span class="count">${gTrain.n ? `${gTrain.ok} von ${gTrain.n} richtig` : "Training"}</span></div>
    <div class="qtitle">${esc(b.t)} · ${eye === "R" ? "rechtes" : "linkes"} Auge · ${esc(ort)}</div>
    <p class="q">Welchen Efron-Grad gibst du?</p>
    <div class="gbig">${b.draw(g, seed)}</div>
    <div class="gchips">${steps.map(s=>`<button data-g="${s}">${String(s).replace(".", ",")}</button>`).join("")}</div>
    <div id="gfb"></div>`;
  $("#back").onclick = gradingView;
  app.querySelectorAll("[data-g]").forEach(x=>x.onclick = ()=>gradingCheck(+x.dataset.g));
  window.scrollTo(0,0);
}
function gradingCheck(pick){
  const c = gTrain.cur, b = GRADING.find(x=>x.k === c.k), ok = Math.abs(pick - c.g) <= .5;
  gTrain.n++; if(ok) gTrain.ok++;
  app.querySelectorAll("[data-g]").forEach(x=>{ x.disabled = true; if(+x.dataset.g === pick) x.classList.add(ok ? "good" : "bad"); });
  const doc = `${c.eye}: ${b.t}, ${c.ort}, Efron ${String(c.g.toFixed(1)).replace(".", ",")} (${gWord(c.g)})`;
  $("#gfb").innerHTML = `<div class="fb ${ok ? "ok" : "no"}" role="status"><strong>${ok ? "Passt." : "Daneben."} Das Bild ist gezeichnet als Grad ${String(c.g.toFixed(1)).replace(".", ",")} (${gWord(c.g)}).</strong>
      <p>Bis 0,5 Abweichung zählt als richtig, so groß ist der Unterschied auch zwischen zwei Untersuchern.</p></div>
    <div class="tipbox"><b>So dokumentierst du es</b><p style="margin:4px 0 0">${esc(doc)}<br><b>Bewertung:</b> ${esc(gAct(c.g))}</p></div>
    <p class="small" style="margin:12px 0 4px">Zum Vergleich die Stufen 0–4:</p>
    <div class="gstrip">${[0,1,2,3,4].map(i=>`<figure>${b.draw(i, 1000 + i)}<figcaption><b>${i}</b> ${esc(b.st[i])}</figcaption></figure>`).join("")}</div>
    <button class="primary" id="gnext">Nächstes Bild</button>`;
  $("#gnext").onclick = gradingTrain;
}

/* ------------------ Start ------------------ */
route();
initSync();
initCardSync();
initDesktop();
updateBadge();
initTour();

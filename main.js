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

/* ------------------ Grading nach Efron: realistische Übungsbilder ------------------ */
/* Die Bilder werden im Gerät berechnet (Canvas): eigene Darstellung, keine Fotos und keine Kopie der Efron-Tafeln. */
function gRng(seed){ let a = seed >>> 0; return ()=>{ a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const GW = 560, GH = 350;
const gCl = (v, a = 0, b = 1)=>v < a ? a : v > b ? b : v;
const gSm = (a, b, v)=>{ const t = gCl((v - a) / (b - a)); return t * t * (3 - 2 * t); };
const gHex = s=>[1, 3, 5].map(i=>parseInt(s.slice(i, i + 2), 16));
const gMix = (a, b, t)=>{ const A = gHex(a), B = gHex(b); return "#" + A.map((v, i)=>Math.round(v + (B[i] - v) * gCl(t)).toString(16).padStart(2, "0")).join(""); };
const gA = (hex, a)=>{ const [r, g, b] = gHex(hex); return `rgba(${r},${g},${b},${a})`; };
function gCv(w, h){ const c = document.createElement("canvas"); c.width = Math.max(1, Math.round(w)); c.height = Math.max(1, Math.round(h)); return c; }
function g2d(c){ try { return c.getContext("2d"); } catch(e){ return null; } }
function gLayer(W, H, S){ const c = gCv(W, H), x = g2d(c); x.setTransform(S, 0, 0, S, 0, 0); return [c, x]; }
/* glatte Rauschfunktion (periodisch 128) und fraktales Rauschen */
function gNoise(r, cell){
  const N = 128, p = new Float32Array(N * N); for(let i = 0; i < p.length; i++) p[i] = r();
  return (x, y)=>{ x /= cell; y /= cell; const xi = Math.floor(x), yi = Math.floor(y), u = x - xi, v = y - yi, X = xi & 127, Y = yi & 127, X1 = (X + 1) & 127, Y1 = (Y + 1) & 127;
    const a = p[Y * N + X], b = p[Y * N + X1], c = p[Y1 * N + X], d = p[Y1 * N + X1], su = u * u * (3 - 2 * u), sv = v * v * (3 - 2 * v);
    return a + (b - a) * su + (c - a) * sv + (a - b - c + d) * su * sv; };
}
function gFbm(r, cell, oct = 4){ const ns = []; for(let i = 0; i < oct; i++) ns.push(gNoise(r, cell / Math.pow(2, i)));
  return (x, y)=>{ let s = 0, a = 1, t = 0; for(const n of ns){ s += n(x, y) * a; t += a; a *= .5; } return s / t; }; }
/* Pixel-Ebene: fn(x, y, o) in Bildkoordinaten (560×350), schreibt Farbe in o */
function gPix(W, H, S, fn, x0 = 0, y0 = 0, x1 = GW, y1 = GH){
  const c = gCv(W, H), ctx = g2d(c), X0 = Math.max(0, Math.floor(x0 * S)), Y0 = Math.max(0, Math.floor(y0 * S)), X1 = Math.min(W, Math.ceil(x1 * S)), Y1 = Math.min(H, Math.ceil(y1 * S));
  const w = X1 - X0, h = Y1 - Y0; if(w <= 0 || h <= 0) return c;
  const img = ctx.createImageData(w, h), d = img.data, o = [0, 0, 0, 255];
  for(let j = 0; j < h; j++) for(let i = 0; i < w; i++){ o[3] = 255; fn((X0 + i + .5) / S, (Y0 + j + .5) / S, o); const k = (j * w + i) * 4; d[k] = o[0]; d[k + 1] = o[1]; d[k + 2] = o[2]; d[k + 3] = o[3]; }
  ctx.putImageData(img, X0, Y0); return c;
}
/* Weichzeichnen durch Verkleinern und Vergrößern (ohne ctx.filter, läuft auch auf älteren iPads) */
function gBlur(src, px){
  if(px < .7) return src;
  const n = Math.max(1, Math.min(6, Math.round(Math.log2(px * 1.5)))), sizes = []; let c = src;
  for(let i = 0; i < n; i++){ const d = gCv(c.width / 2, c.height / 2); g2d(d).drawImage(c, 0, 0, d.width, d.height); sizes.push([c.width, c.height]); c = d; }
  for(let i = n - 1; i >= 0; i--){ const d = gCv(sizes[i][0], sizes[i][1]); g2d(d).drawImage(c, 0, 0, d.width, d.height); c = d; }
  return c;
}
function gPut(x, layer, op = "source-over", alpha = 1){ x.save(); x.setTransform(1, 0, 0, 1, 0, 0); x.globalCompositeOperation = op; x.globalAlpha = gCl(alpha); x.drawImage(layer, 0, 0, x.canvas.width, x.canvas.height); x.restore(); }
function gFlip(x, W, H, fx, fy){ if(!fx && !fy) return; const t = gCv(W, H); g2d(t).drawImage(x.canvas, 0, 0); x.save(); x.setTransform(fx ? -1 : 1, 0, 0, fy ? -1 : 1, fx ? W : 0, fy ? H : 0); x.clearRect(0, 0, W, H); x.drawImage(t, 0, 0); x.restore(); }
/* Kurven */
function gBez(P, t){ const [a, b, c, d] = P, u = 1 - t; return [u * u * u * a[0] + 3 * u * u * t * b[0] + 3 * u * t * t * c[0] + t * t * t * d[0], u * u * u * a[1] + 3 * u * u * t * b[1] + 3 * u * t * t * c[1] + t * t * t * d[1]]; }
function gBezD(P, t){ const [a, b, c, d] = P, u = 1 - t; return [3 * u * u * (b[0] - a[0]) + 6 * u * t * (c[0] - b[0]) + 3 * t * t * (d[0] - c[0]), 3 * u * u * (b[1] - a[1]) + 6 * u * t * (c[1] - b[1]) + 3 * t * t * (d[1] - c[1])]; }
function gCurve(x, P){ x.beginPath(); x.moveTo(P[0][0], P[0][1]); x.bezierCurveTo(P[1][0], P[1][1], P[2][0], P[2][1], P[3][0], P[3][1]); }
function gAp(up, lo){ const p = new Path2D(); p.moveTo(up[0][0], up[0][1]); p.bezierCurveTo(up[1][0], up[1][1], up[2][0], up[2][1], up[3][0], up[3][1]); p.lineTo(lo[3][0], lo[3][1]); p.bezierCurveTo(lo[2][0], lo[2][1], lo[1][0], lo[1][1], lo[0][0], lo[0][1]); p.closePath(); return p; }
/* Gefäßbaum: Liste von Polylinien [x, y, Breite]; fan = Verzweigung erst im vorderen Teil */
function gVes(r, o, out = []){
  const grow = (x, y, a, len, w, depth)=>{
    const n = Math.max(3, Math.round(len / 4.5)), st = len / n, pts = [[x, y, w]]; let da = 0;
    for(let i = 1; i <= n; i++){
      da = da * .55 + (r() - .5) * o.wig; a += da;
      if(o.tx != null){ let d = Math.atan2(o.ty - y, o.tx - x) - a; while(d > Math.PI) d -= 2 * Math.PI; while(d < -Math.PI) d += 2 * Math.PI; a += d * o.steer; }
      x += Math.cos(a) * st; y += Math.sin(a) * st;
      const ww = w * (1 - o.taper * i / n); pts.push([x, y, ww]);
      if(depth > 0 && i > 1 && i < n - 1 && i / n > (o.fan || 0) && r() < o.branch) grow(x, y, a + (r() < .5 ? -1 : 1) * (.3 + r() * .75), len * (.25 + r() * .4) * (1 - i / n * .4), ww * .65, depth - 1);
    }
    out.push(pts);
  };
  grow(o.x, o.y, o.a, o.len, o.w, o.depth || 0);
  return out;
}
function gDrawVes(x, paths, col){
  x.lineCap = "round"; x.lineJoin = "round";
  for(const p of paths) for(let i = 1; i < p.length; i++){ const w = (p[i - 1][2] + p[i][2]) / 2; x.strokeStyle = col(w); x.lineWidth = Math.max(.35, w); x.beginPath(); x.moveTo(p[i - 1][0], p[i - 1][1]); x.lineTo(p[i][0], p[i][1]); x.stroke(); }
}
const gVesCol = w => w > 2.6 ? "#9c1f27" : w > 1.6 ? "#ad2b2d" : w > .9 ? "#bd3b39" : "#c9534c";
/* Gefäße weich (Halo) und leicht unscharf (Kern) auf die Unterlage multiplizieren */
function gVesPut(x, W, H, S, paths, core, halo, blur = 4, col = gVesCol, soft = .7){
  const [l, lx] = gLayer(W, H, S); gDrawVes(lx, paths, col);
  if(halo > 0) gPut(x, gBlur(l, blur * S), "multiply", halo);
  gPut(x, gBlur(l, soft * S), "multiply", core);
}
function gLash(x, x0, y0, dx, dy, len, curl, w){
  const nx = -dy, ny = dx, ex = x0 + dx * len + nx * curl, ey = y0 + dy * len + ny * curl, cx = x0 + dx * len * .55, cy = y0 + dy * len * .55, L = [], R = [], n = 10;
  for(let i = 0; i <= n; i++){ const t = i / n, u = 1 - t, px = u * u * x0 + 2 * u * t * cx + t * t * ex, py = u * u * y0 + 2 * u * t * cy + t * t * ey;
    const tx = 2 * u * (cx - x0) + 2 * t * (ex - cx), ty = 2 * u * (cy - y0) + 2 * t * (ey - cy), tl = Math.hypot(tx, ty) || 1, ww = w * Math.pow(1 - t * .92, .8) / 2;
    L.push([px - ty / tl * ww, py + tx / tl * ww]); R.push([px + ty / tl * ww, py - tx / tl * ww]); }
  x.beginPath(); x.moveTo(L[0][0], L[0][1]); for(const p of L) x.lineTo(p[0], p[1]); for(const p of R.reverse()) x.lineTo(p[0], p[1]); x.closePath(); x.fill();
}
/* Wimpernreihe entlang einer Lidkurve, in Büscheln, unscharf */
function gLashes(W, H, S, r, C, o){
  const [l, x] = gLayer(W, H, S); x.fillStyle = o.col || "rgba(26,17,12,.97)"; let i = 0;
  while(i < o.n){
    const clump = 1 + Math.floor(r() * 3), t = o.t0 + (o.t1 - o.t0) * (i + r() * .7) / o.n, [px, py] = gBez(C, t), [dx, dy] = gBezD(C, t), dl = Math.hypot(dx, dy) || 1;
    let nx = dy / dl, ny = -dx / dl; if((ny < 0) !== o.up){ nx = -nx; ny = -ny; }
    const side = (t - .5) * o.spread, tip = (r() - .5) * o.len * .3;
    for(let k = 0; k < clump && i < o.n; k++, i++){
      const ax = nx + side + (r() - .5) * .3, ay = ny, al = Math.hypot(ax, ay), len = o.len * (.6 + r() * .65);
      gLash(x, px + (r() - .5) * 5 + nx * o.off, py + (r() - .5) * 2 + ny * o.off, ax / al, ay / al, len, tip + (r() - .5) * len * .15 + (o.curl || 0) * len * (side >= 0 ? 1 : -1), o.w * (.75 + r() * .5));
    }
  }
  return gBlur(l, (o.soft || 0) * S);
}
/* Haut, Sklera, Iris */
const G_SKIN = ["#dcae94", "#d4a184", "#e2b9a2", "#c9967a", "#bf8a6c"];
const G_IRIS = [["#6f8ea6", "#a3b8c6", "#2c4152"], ["#6a4a2f", "#a47c4c", "#33210f"], ["#6b7444", "#ab9a5c", "#2f2d17"], ["#7d93a0", "#b9c2bf", "#37464f"], ["#4e3423", "#7d5a39", "#1f140b"]];
const gSkinPick = r=>G_SKIN[Math.floor(r() * G_SKIN.length)];
const gIrisPal = r=>{ const u = r(); return G_IRIS[u < .36 ? 0 : u < .6 ? 1 : u < .76 ? 2 : u < .88 ? 3 : 4]; };
function gSkinTex(W, H, S, r, base, red = 0){
  const n1 = gFbm(r, 80, 4), n2 = gNoise(r, 2.2), n3 = gNoise(r, 7), B = gHex(gMix(base, "#c8645c", red));
  return gPix(W, H, S, (x, y, o)=>{ const p = n2(x, y), v = (n1(x, y) - .5) * 24 + (p - .5) * 10 - (p > .78 ? (p - .78) * 60 : 0) + (n3(x, y) - .5) * 8; o[0] = B[0] + v; o[1] = B[1] + v * .9; o[2] = B[2] + v * .85; });
}
function gScleraTex(W, H, S, r, base, box){
  const n1 = gFbm(r, 60, 4), n2 = gNoise(r, 3.4), n3 = gFbm(r, 160, 2), B = gHex(base);
  return gPix(W, H, S, (x, y, o)=>{ const v = (n1(x, y) - .5) * 14 + (n2(x, y) - .5) * 4, w = (n3(x, y) - .5) * 14; o[0] = B[0] + v + w * .3; o[1] = B[1] + v * .97; o[2] = B[2] + v * .92 - w * .6; }, ...(box || [0, 0, GW, GH]));
}
function gIrisTex(W, H, S, r, cx, cy, R, pal, pup){
  const kA = 384 / (2 * Math.PI), kB = 1024 / (2 * Math.PI), nA = gNoise(r, 1), nB = gNoise(r, 1), nC = gFbm(r, R * .16, 3), nD = gNoise(r, 1);
  const L = gHex(pal[1]), M = gHex(pal[0]), D = gHex(pal[2]);
  return gPix(W, H, S, (x, y, o)=>{
    const dx = x - cx, dy = y - cy, d = Math.sqrt(dx * dx + dy * dy) / R;
    if(d > 1.03){ o[3] = 0; return; }
    const cn = nC(x, y), th = Math.atan2(dy, dx) + Math.PI + (cn - .5) * .12 * d, f1 = nA(th * kA, d * 3.2), f2 = nB(th * kB, d * 7);
    const col = .5 + .03 * Math.sin(th * 9 + cn * 5), tz = gSm(col - .05, col + .07, d), fib = .86 + .24 * (f1 - .5) + .14 * (f2 - .5);
    let c0 = L[0] + (M[0] - L[0]) * tz, c1 = L[1] + (M[1] - L[1]) * tz, c2 = L[2] + (M[2] - L[2]) * tz;
    const cr = Math.exp(-Math.pow((d - col) / .035, 2)) * .1, crypt = gSm(.34, .22, cn) * (d > col ? .28 : .12), furrow = Math.pow(Math.max(0, Math.sin(d * 46 + cn * 3)), 18) * .14 * gSm(.6, .8, d);
    const k = fib * (1 + cr - crypt - furrow) * (.88 + .26 * cn); c0 *= k; c1 *= k; c2 *= k;
    const lm = gSm(.78, 1, d) * .8; c0 += (D[0] - c0) * lm; c1 += (D[1] - c1) * lm; c2 += (D[2] - c2) * lm;
    const ru = gSm(pup + .05, pup, d) * .8; c0 += (40 - c0) * ru; c1 += (25 - c1) * ru; c2 += (18 - c2) * ru;
    const pe = gSm(pup - .012, pup + .006, d), pn = 5 + nD(th * kA * 2, d * 4) * 5;
    o[0] = pn + (c0 - pn) * pe; o[1] = pn * .8 + (c1 - pn * .8) * pe; o[2] = pn * .8 + (c2 - pn * .8) * pe; o[3] = 255 * gSm(1.03, .99, d);
  }, cx - R * 1.05, cy - R * 1.05, cx + R * 1.05, cy + R * 1.05);
}
/* Hornhaut: Limbussaum und Reflex der Lichtquelle */
function gCornea(x, W, H, S, r, cx, cy, R, scl, refl = 1){
  const lg = x.createRadialGradient(cx, cy, R * .9, cx, cy, R * 1.08);
  lg.addColorStop(0, gA(scl, 0)); lg.addColorStop(.48, "rgba(165,176,188,.2)"); lg.addColorStop(.64, gA(scl, .5)); lg.addColorStop(1, gA(scl, 0));
  x.fillStyle = lg; x.beginPath(); x.arc(cx, cy, R * 1.1, 0, Math.PI * 2); x.fill();
  if(!refl) return;
  const [l, lx] = gLayer(W, H, S), hx = cx + R * (.2 + r() * .1), hy = cy - R * (.3 + r() * .08), s = Math.min(R, 130);
  lx.fillStyle = "#fff"; lx.beginPath(); lx.ellipse(hx, hy, s * .055, s * .09, -.25, 0, Math.PI * 2); lx.fill();
  lx.fillStyle = "rgba(255,255,255,.35)"; lx.beginPath(); lx.ellipse(hx - s * .25, hy + s * .05, s * .05, s * .07, -.25, 0, Math.PI * 2); lx.fill();
  gPut(x, gBlur(l, 2.5 * S), "screen", .6 * refl); gPut(x, gBlur(l, .8 * S), "screen", .85 * refl);
}
/* Kugelschattierung und Glanz auf der feuchten Bindehaut */
function gShade(x, cx, cy, r0, r1, a){ const g = x.createRadialGradient(cx, cy, r0, cx, cy, r1); g.addColorStop(0, "rgba(255,255,255,0)"); g.addColorStop(1, `rgba(120,85,75,${a})`); x.save(); x.globalCompositeOperation = "multiply"; x.fillStyle = g; x.fillRect(0, 0, GW, GH); x.restore(); }
function gGloss(x, W, H, S, r, box, n, a){ const [l, lx] = gLayer(W, H, S); lx.fillStyle = "#fff";
  for(let i = 0; i < n; i++){ lx.globalAlpha = .4 + r() * .6; lx.beginPath(); lx.ellipse(box[0] + r() * (box[2] - box[0]), box[1] + r() * (box[3] - box[1]), 1 + r() * 3, .6 + r() * 1.4, r() * 3, 0, 7); lx.fill(); }
  lx.globalAlpha = 1; gPut(x, gBlur(l, 1 * S), "screen", a); }
/* Augenszene: Bulbus (Callback), Lider als eigene, unscharfe Ebene, Wimpern */
function gEyeScene(x, W, H, S, r, P){
  const skin = P.skin || gSkinPick(r), ap = gAp(P.up, P.lo);
  const [gl, gx] = gLayer(W, H, S); P.globe(gx);
  const [sl, sx] = gLayer(W, H, S); sx.strokeStyle = "#4a281d"; sx.lineWidth = 30; gCurve(sx, P.up); sx.stroke(); sx.lineWidth = 14; gCurve(sx, P.lo); sx.stroke();
  gPut(gx, gBlur(sl, 10 * S), "multiply", .4);
  gx.strokeStyle = "rgba(255,255,255,.4)"; gx.lineWidth = 5; gCurve(gx, P.lo); gx.stroke(); gx.strokeStyle = "rgba(255,255,255,.75)"; gx.lineWidth = 1.3; gCurve(gx, P.lo.map(p=>[p[0], p[1] - 2.6])); gx.stroke();
  gPut(x, gl);
  const [ll, lx] = gLayer(W, H, S); lx.drawImage(gSkinTex(W, H, S, r, skin, P.skinRed || 0), 0, 0, GW, GH);
  const sh = (C, dy, col, wd, a)=>{ lx.save(); lx.globalAlpha = a; lx.strokeStyle = col; lx.lineWidth = wd; gCurve(lx, C.map(p=>[p[0], p[1] + dy])); lx.stroke(); lx.restore(); };
  sh(P.up, -26, "#fff4ea", 22, .16); sh(P.up, -62, "#6a3d2c", 20, .12); sh(P.lo, 16, "#fff4ea", 14, .12);
  const mar = gMix(skin, "#bf7568", .6); lx.lineCap = "round"; lx.strokeStyle = mar; lx.lineWidth = 13; gCurve(lx, P.up); lx.stroke(); lx.lineWidth = 11; gCurve(lx, P.lo); lx.stroke();
  lx.strokeStyle = "rgba(70,35,28,.45)"; lx.lineWidth = 1.6; gCurve(lx, P.up); lx.stroke(); gCurve(lx, P.lo); lx.stroke();
  lx.fillStyle = "#000"; lx.globalCompositeOperation = "destination-out"; lx.fill(ap); lx.globalCompositeOperation = "source-over";
  gPut(x, gBlur(ll, (P.dofLid || 1.2) * S));
  if(P.lashLo !== false) gPut(x, gLashes(W, H, S, r, P.lo, { n: P.nLo || 20, len: P.lenLo || 24, up: false, w: 1.8, off: 4, spread: .9, t0: .1, t1: .9, soft: P.dofLash || 1.2 }));
  if(P.lashUp !== false) gPut(x, gLashes(W, H, S, r, P.up, { n: P.nUp || 44, len: P.lenUp || 55, up: true, w: 2.6, off: 4, spread: 1, curl: .12, t0: .05, t1: .95, soft: P.dofLash || 1.2 }));
}
/* Fotoeindruck: leicht weich, Vignette, Korn */
function gFinish(x, W, H, S, r, vig = .3, grain = 7, soft = .45){
  if(soft > 0){ const t = gCv(W, H); g2d(t).drawImage(x.canvas, 0, 0); gPut(x, gBlur(t, 1.4 * S), "source-over", soft); }
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0);
  const v = x.createRadialGradient(W / 2, H / 2, Math.min(W, H) * .4, W / 2, H / 2, Math.max(W, H) * .72); v.addColorStop(0, "rgba(0,0,0,0)"); v.addColorStop(1, `rgba(0,0,0,${vig})`);
  x.fillStyle = v; x.fillRect(0, 0, W, H);
  const img = x.getImageData(0, 0, W, H), d = img.data; for(let i = 0; i < d.length; i += 4){ const n = (r() - .5) * grain; d[i] += n; d[i + 1] += n * .95; d[i + 2] += n * 1.05; }
  x.putImageData(img, 0, 0); x.restore();
}

/* 1 Bindehautrötung bulbär: Blick auf die seitliche Bindehaut, Hornhaut am Bildrand */
function gpBulbar(x, W, H, S, g, r, o){
  const cx = 26, cy = 178, R = 222, scl = gMix("#efe9df", "#f1d8d1", g / 4 * .6), pal = gIrisPal(r);
  gEyeScene(x, W, H, S, r, { up: [[-40, 52], [150, -8], [390, 6], [600, 74]], lo: [[-40, 330], [170, 372], [390, 352], [600, 292]], lenUp: 80, nUp: 40, lenLo: 34, nLo: 18, dofLid: 2.2, dofLash: 2.8,
    globe(x){
      gPut(x, gScleraTex(W, H, S, r, scl));
      const deep = []; for(let i = 0; i < 5; i++){ const a = (r() - .5) * 1.6; gVes(r, { x: cx + Math.cos(a) * R * 1.07, y: cy + Math.sin(a) * R * 1.07, a: a + (r() - .5) * .3, len: 140 + r() * 170, w: 2.4, wig: .1, steer: 0, taper: .3, branch: .05, depth: 1 }, deep); }
      gVesPut(x, W, H, S, deep, .12 + g * .03, .08, 3, ()=>"#7c4160", 2.2);
      const [fl, fx] = gLayer(W, H, S), gr = fx.createRadialGradient(640, 180, 40, 640, 180, 430); gr.addColorStop(0, "#df6f72"); gr.addColorStop(.55, "#eb9897"); gr.addColorStop(1, "rgba(240,190,190,0)");
      fx.fillStyle = gr; fx.fillRect(0, 0, GW, GH); fx.fillStyle = "rgba(225,110,112,.7)"; fx.fillRect(250, 0, 330, 78); fx.fillRect(250, 285, 330, 70);
      gPut(x, gBlur(fl, 26 * S), "multiply", .05 + g * .16);
      const fine = [], nf = Math.round(5 + g * 8 + g * g * 4);
      for(let i = 0; i < nf; i++) gVes(r, { x: 270 + r() * 300, y: 50 + r() * 260, a: r() * 6.3, len: 22 + r() * 50, w: .5 + r() * .45 + g * .1, wig: .75, steer: 0, taper: .5, branch: .35, depth: 2 }, fine);
      gVesPut(x, W, H, S, fine, .2 + g * .13, .04 + g * .07, 3);
      const n = Math.round(4 + g * 4.6), tr = [];
      for(let i = 0; i < n; i++){
        const u = r(), sx = u < .5 ? 560 + r() * 30 : 300 + r() * 270, sy = u < .5 ? 60 + r() * 240 : (u < .75 ? 30 + r() * 30 : 300 + r() * 30);
        const ta = (r() - .5) * 1.5, tx = cx + Math.cos(ta) * R * 1.04, ty = cy + Math.sin(ta) * R * 1.04, dist = Math.hypot(tx - sx, ty - sy);
        gVes(r, { x: sx, y: sy, a: Math.atan2(ty - sy, tx - sx) + (r() - .5) * .5, len: dist * (.55 + r() * .45), w: 1.2 + g * .6 + r() * .9, wig: .22 + g * .05, steer: .06, tx, ty, taper: .75, branch: .16 + g * .04, depth: 3 }, tr);
      }
      gVesPut(x, W, H, S, tr, .5 + g * .11, .12 + g * .1, 4.5);
      gShade(x, cx + 60, cy, R * 1.1, R * 2.7, .3);
      gPut(x, gBlur(gIrisTex(W, H, S, r, cx, cy, R, pal, .33 + r() * .05), .8 * S));
      gCornea(x, W, H, S, r, cx, cy, R, scl);
      gGloss(x, W, H, S, r, [280, 70, 560, 290], 14, .5);
    } });
  if(o.nasal){ const [cl, c2] = gLayer(W, H, S); c2.fillStyle = "#d48582"; c2.beginPath(); c2.ellipse(570, 180, 34, 60, 0, 0, 7); c2.fill(); c2.fillStyle = "rgba(236,170,162,.85)"; c2.beginPath(); c2.ellipse(528, 180, 10, 72, 0, 0, 7); c2.fill(); gPut(x, gBlur(cl, 4 * S), "source-over", .85); }
  gFinish(x, W, H, S, r);
  gFlip(x, W, H, o.flipX, false);
}

/* 2 Limbusrötung: Auge von vorn, nah */
function gpLimbal(x, W, H, S, g, r, o){
  const cx = 280, cy = 184, R = 150, scl = "#efe9df", pal = gIrisPal(r);
  const wt = a=>{ const s = Math.sin(a); return o.ort === "oben" ? gSm(.15, -.7, s) * .88 + .12 : o.ort === "unten" ? gSm(-.15, .7, s) * .88 + .12 : .9; };
  gEyeScene(x, W, H, S, r, { up: [[-80, 180], [90, 8], [470, 4], [640, 176]], lo: [[-80, 180], [100, 386], [460, 386], [640, 176]], dofLid: 2, dofLash: 2.6, lenUp: 66, nUp: 50,
    globe(x){
      gPut(x, gScleraTex(W, H, S, r, scl));
      const bp = []; for(let i = 0; i < 10; i++){ const left = r() < .5, sx = left ? -10 + r() * 60 : 510 + r() * 60, sy = 90 + r() * 190, ta = left ? Math.PI + (r() - .5) * 1.2 : (r() - .5) * 1.2, tx = cx + Math.cos(ta) * R * 1.2, ty = cy + Math.sin(ta) * R * 1.2;
        gVes(r, { x: sx, y: sy, a: Math.atan2(ty - sy, tx - sx), len: Math.hypot(tx - sx, ty - sy) * (.45 + r() * .4), w: 1.1 + r() * .9, wig: .3, steer: .07, tx, ty, taper: .75, branch: .2, depth: 2 }, bp); }
      gVesPut(x, W, H, S, bp, .5, .13, 4);
      const [fl, fx] = gLayer(W, H, S); fx.lineCap = "butt";
      for(let a = 0; a < Math.PI * 2; a += .04){ fx.strokeStyle = `rgba(214,92,92,${wt(a)})`; fx.lineWidth = R * .34; fx.beginPath(); fx.arc(cx, cy, R * 1.17, a, a + .05); fx.stroke(); }
      gPut(x, gBlur(fl, 12 * S), "multiply", .02 + g * .17);
      const lp = [], n = Math.round(36 + g * 70);
      for(let i = 0; i < n; i++){ const a = r() * Math.PI * 2; if(r() > wt(a)) continue; const r0 = R * (1.06 + r() * (.16 + g * .05));
        gVes(r, { x: cx + Math.cos(a) * r0, y: cy + Math.sin(a) * r0, a: a + Math.PI + (r() - .5) * .8, len: (r0 - R * .995) * (1 + r() * .3), w: .4 + g * .2 + r() * .3, wig: .7, steer: .12, tx: cx, ty: cy, taper: .35, branch: .3, depth: 1 }, lp); }
      if(g > .8) for(let i = 0; i < g * 22; i++){ const a = r() * Math.PI * 2; if(r() > wt(a)) continue; const rr = R * (1.03 + r() * .06); gVes(r, { x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, a: a + Math.PI / 2 * (r() < .5 ? 1 : -1), len: 8 + r() * 16, w: .45 + g * .14, wig: .7, steer: 0, taper: .3, branch: .2, depth: 1 }, lp); }
      gVesPut(x, W, H, S, lp, .32 + g * .13, .08 + g * .1, 2.5, gVesCol, .9);
      gShade(x, cx, cy, R * 1.3, R * 2.6, .28);
      gPut(x, gBlur(gIrisTex(W, H, S, r, cx, cy, R, pal, .3 + r() * .07), .8 * S));
      gCornea(x, W, H, S, r, cx, cy, R, scl);
      gGloss(x, W, H, S, r, [40, 120, 520, 260], 10, .45);
    } });
  gFinish(x, W, H, S, r);
}

/* 3 Hornhautstippung: Fluoreszein im Kobaltblaulicht */
function gpStain(x, W, H, S, g, r, o){
  const cx = 280, cy = 184, R = 150, scl = "#efe9df", up = [[-80, 180], [90, 8], [470, 4], [640, 176]], lo = [[-80, 180], [100, 386], [460, 386], [640, 176]];
  gEyeScene(x, W, H, S, r, { up, lo, dofLid: 2.4, dofLash: 2.6, lenUp: 60,
    globe(x){ gPut(x, gScleraTex(W, H, S, r, scl)); const p = []; for(let i = 0; i < 8; i++){ const left = r() < .5; gVes(r, { x: left ? 10 + r() * 50 : 500 + r() * 60, y: 110 + r() * 150, a: left ? (r() - .5) : Math.PI + (r() - .5), len: 70 + r() * 60, w: 1.4, wig: .3, steer: 0, taper: .6, branch: .2, depth: 1 }, p); }
      gVesPut(x, W, H, S, p, .5, .1); gShade(x, cx, cy, R * 1.3, R * 2.6, .3); gPut(x, gIrisTex(W, H, S, r, cx, cy, R, gIrisPal(r), .3)); gCornea(x, W, H, S, r, cx, cy, R, scl, 0); } });
  // in Kobaltblau umfärben
  x.save(); x.setTransform(1, 0, 0, 1, 0, 0); const img = x.getImageData(0, 0, W, H), d = img.data;
  for(let i = 0; i < d.length; i += 4){ const L = Math.pow((d[i] * .3 + d[i + 1] * .59 + d[i + 2] * .11) / 255, 1.35); d[i] = 4 + L * 26; d[i + 1] = 8 + L * 60; d[i + 2] = 20 + L * 175; }
  x.putImageData(img, 0, 0); x.restore();
  const ap = gAp(up, lo), [rl, rx] = gLayer(W, H, S); rx.fillStyle = "#cfe0ff"; rx.beginPath(); rx.ellipse(cx + R * .25, cy - R * .32, 7, 11, -.25, 0, 7); rx.fill(); gPut(x, gBlur(rl, 2 * S), "screen", .8); gPut(x, rl, "screen", .6);
  // Tränenfilm und Meniskus
  const [fl, fx] = gLayer(W, H, S); fx.save(); fx.clip(ap); fx.fillStyle = "rgba(40,170,70,.12)"; fx.beginPath(); fx.arc(cx, cy, R, 0, 7); fx.fill(); fx.strokeStyle = "rgba(100,225,100,.55)"; fx.lineWidth = 7; gCurve(fx, lo.map(p=>[p[0], p[1] - 1])); fx.stroke(); fx.restore();
  gPut(x, gBlur(fl, 2.5 * S), "lighter", .75);
  // Stippen
  const N = Math.round(1.8 * g * g * g + 4.5 * g), ctr = o.ort === "oben" ? [cx, cy - R * .52] : o.ort === "zentral" ? [cx, cy] : [cx, cy + R * .5];
  const sp = o.ort === "zentral" ? [R * .34, R * .3] : [R * .5, R * .22], K = 1 + Math.round(g * 1.2), cl = [];
  for(let i = 0; i < K; i++) cl.push([ctr[0] + (r() - .5) * sp[0] * 1.5, ctr[1] + (r() - .5) * sp[1] * 1.3]);
  const gs = ()=>{ let s = 0; for(let i = 0; i < 4; i++) s += r(); return (s - 2) / .58; }, inAp = (px, py)=>{ const t = (px + 80) / 720; return py > gBez(up, t)[1] + 8 && py < gBez(lo, t)[1] - 6; };
  const [dl, dx] = gLayer(W, H, S); dx.fillStyle = "#c8ff7a"; let placed = 0, tries = 0;
  while(placed < N && tries++ < N * 30){
    const inCl = r() < .3 + g * .1, c = inCl ? cl[Math.floor(r() * K)] : ctr, s = inCl ? [R * (.06 + g * .025), R * (.05 + g * .02)] : sp;
    const px = c[0] + gs() * s[0], py = c[1] + gs() * s[1];
    if(Math.hypot(px - cx, py - cy) > R * .95 || !inAp(px, py)) continue;
    dx.globalAlpha = .7 + r() * .3; dx.beginPath(); dx.arc(px, py, .7 + r() * 1.1, 0, 7); dx.fill(); placed++;
  }
  dx.globalAlpha = 1;
  if(g > 2.7) for(let i = 0; i < Math.round((g - 2.5) * 3); i++){ const c = cl[i % K], ex = 5 + (g - 2.6) * 10 + r() * 6, ey = 3 + (g - 2.6) * 6 + r() * 3;
    dx.fillStyle = "rgba(150,240,100,.1)"; dx.beginPath(); dx.ellipse(c[0], c[1], ex, ey, 0, 0, 7); dx.fill(); dx.fillStyle = "#c8ff7a";
    for(let q = 0; q < ex * ey * .5; q++){ const a = r() * 6.3, rr = Math.sqrt(r()); dx.globalAlpha = .5 + r() * .5; dx.beginPath(); dx.arc(c[0] + Math.cos(a) * rr * ex, c[1] + Math.sin(a) * rr * ey, .6 + r() * .8, 0, 7); dx.fill(); } dx.globalAlpha = 1; }
  gPut(x, gBlur(dl, 3.5 * S), "lighter", .55); gPut(x, gBlur(dl, 1.2 * S), "lighter", .7); gPut(x, gBlur(dl, .8 * S), "lighter", .55);
  gFinish(x, W, H, S, r, .5, 6, .35);
}

/* 4 Neovaskularisation: Ausschnitt am oberen Limbus */
function gpNeo(x, W, H, S, g, r, o){
  const cx = 280, cy = 590, R = 455, scl = "#ede6dc", skin = gSkinPick(r);
  gPut(x, gScleraTex(W, H, S, r, scl));
  const cp = []; for(let i = 0; i < 12; i++) gVes(r, { x: r() * GW, y: 5 + r() * 80, a: (r() < .5 ? 0 : Math.PI) + (r() - .5) * 1.4, len: 80 + r() * 110, w: .9 + r() * 1.4, wig: .35, steer: 0, taper: .65, branch: .3, depth: 2 }, cp);
  gVesPut(x, W, H, S, cp, .45, .12);
  // Iris unscharf hinter der klaren Hornhaut
  const [il, ilx] = gLayer(W, H, S); ilx.drawImage(gIrisTex(W, H, S, r, cx, cy, R * .985, gIrisPal(r), .3), 0, 0, GW, GH);
  ilx.fillStyle = "rgba(128,128,128,.22)"; ilx.globalCompositeOperation = "source-atop"; ilx.fillRect(0, 0, GW, GH); gPut(x, gBlur(il, 5 * S));
  gCornea(x, W, H, S, r, cx, cy, R, scl, 0);
  const lp = []; for(let a = -Math.PI * .92; a < -Math.PI * .08; a += .01 + r() * .009){ const rr = R * (1.004 + r() * .018); gVes(r, { x: cx + Math.cos(a) * rr, y: cy + Math.sin(a) * rr, a: a + Math.PI + (r() - .5) * .3, len: 4 + r() * 7, w: .5 + r() * .35, wig: .4, steer: 0, taper: .3, branch: 0 }, lp); }
  gVesPut(x, W, H, S, lp, .28, .1, 2);
  const nv = [], n = Math.round(g * 5.5 + (g > .3 ? 1 : 0));
  for(let i = 0; i < n; i++){ const a = -Math.PI / 2 + (r() - .5) * 1.45, r0 = R * 1.012, len = 12 + g * 34 + r() * g * 14;
    gVes(r, { x: cx + Math.cos(a) * r0, y: cy + Math.sin(a) * r0, a: a + Math.PI + (r() - .5) * .35, len, w: 1.1 + g * .22 + r() * .4, wig: .3, steer: .1, tx: cx, ty: cy, taper: .55, branch: .2 + g * .05, depth: 2, fan: .35 }, nv); }
  if(g > 2.6){ const [hl, hx] = gLayer(W, H, S); hx.fillStyle = "#fff"; for(const p of nv){ const e = p[p.length - 1]; hx.beginPath(); hx.arc(e[0], e[1], 10 + r() * 12, 0, 7); hx.fill(); } gPut(x, gBlur(hl, 12 * S), "screen", (g - 2.6) * .14); }
  gVesPut(x, W, H, S, nv, .85, .18, 2.5, w => w > 1.6 ? "#a8262c" : "#bd3a3a", .6);
  gGloss(x, W, H, S, r, [20, 40, 540, 110], 8, .35);
  const tg = x.createLinearGradient(0, 0, 0, 90); tg.addColorStop(0, "rgba(80,45,35,.55)"); tg.addColorStop(1, "rgba(80,45,35,0)"); x.save(); x.globalCompositeOperation = "multiply"; x.fillStyle = tg; x.fillRect(0, 0, GW, 90); x.restore();
  gFinish(x, W, H, S, r);
  gFlip(x, W, H, false, o.ort === "unten");
}

/* 5 Papilläre Konjunktivitis: ektropioniertes Oberlid */
function gpPapil(x, W, H, S, g, r, o){
  const skin = gSkinPick(r);
  gPut(x, gBlur(gSkinTex(W, H, S, r, skin), 3.5 * S));
  // Bulbus unten, unscharf
  const [bl, bx] = gLayer(W, H, S), gp = new Path2D(); gp.ellipse(280, 440, 340, 196, 0, 0, Math.PI * 2); bx.save(); bx.clip(gp); bx.drawImage(gScleraTex(W, H, S, r, "#efe8de"), 0, 0, GW, GH);
  const bp = []; for(let i = 0; i < 7; i++) gVes(r, { x: 40 + r() * 480, y: 250 + r() * 30, a: Math.PI / 2 + (r() - .5), len: 50 + r() * 40, w: 1.2, wig: .4, steer: 0, taper: .6, branch: .2, depth: 1 }, bp); gVesPut(bx, W, H, S, bp, .5, .12);
  bx.drawImage(gIrisTex(W, H, S, r, 280, 465, 130, gIrisPal(r), .32), 0, 0, GW, GH); gCornea(bx, W, H, S, r, 280, 465, 130, "#efe8de"); bx.restore();
  gPut(x, gBlur(bl, 4.5 * S));
  // Tarsus (Lidinnenseite), leicht unregelmäßig
  const j = ()=>(r() - .5) * 10, tp = new Path2D(); tp.moveTo(44, 96); tp.quadraticCurveTo(280, 56 + j(), 516, 96); tp.bezierCurveTo(534 + j(), 150, 522, 236 + j(), 432, 260 + j()); tp.quadraticCurveTo(280, 284 + j(), 128, 260 + j()); tp.bezierCurveTo(38, 236 + j(), 26 + j(), 150, 44, 96); tp.closePath();
  const [shl, shx] = gLayer(W, H, S); shx.fillStyle = "#3a1d16"; shx.translate(0, 10); shx.fill(tp); gPut(x, gBlur(shl, 12 * S), "multiply", .5);
  const s = [4, 5.5, 8.5, 13, 23], gi = Math.min(3, Math.floor(g)), sp = s[gi] + (s[gi + 1] - s[gi]) * (g - gi), rel = gCl((g - .4) / 1.5), base = gHex(gMix("#e89f95", "#c54446", g / 4));
  const hs = sp, grid = new Map(), key = (i, j)=>i + "," + j;
  if(rel > 0) for(let y = 40, row = 0; y < 295; y += sp * .866, row++) for(let xx = 20 + (row % 2) * sp / 2; xx < 545; xx += sp){
    if(g > 2.4 && r() < .09) continue;
    const c = [xx + (r() - .5) * sp * .62, y + (r() - .5) * sp * .62]; const k = key(Math.floor(c[0] / hs), Math.floor(c[1] / hs)); if(!grid.has(k)) grid.set(k, []); grid.get(k).push(c); }
  const nT = gFbm(r, 34, 3), nV = gNoise(r, 2), nM = gNoise(r, 1), lxd = -.55, lyd = -.83, tuftA = gSm(1.7, 3.3, g) * .7, mg = gCl(1 - g / 1.7) * .85, flat = gSm(2.8, 3.8, g);
  const tex = gPix(W, H, S, (px, py, out)=>{
    let c0 = base[0], c1 = base[1], c2 = base[2]; const t = (nT(px, py) - .5) * 20 + (nV(px, py) - .5) * 6; c0 += t; c1 += t * .8; c2 += t * .8;
    if(mg > 0){ const m = Math.pow(Math.max(0, Math.sin(px * .33 + nM(px * .08, py * .015) * 5)), 3) * mg * gSm(90, 125, py) * gSm(262, 215, py); c0 += (236 - c0) * m; c1 += (200 - c1) * m; c2 += (150 - c2) * m; }
    if(rel > 0){
      const gx = Math.floor(px / hs), gy = Math.floor(py / hs); let d1 = 1e9, d2 = 1e9, b = null, b2 = null;
      for(let i = -1; i <= 1; i++) for(let j = -1; j <= 1; j++){ const L = grid.get(key(gx + i, gy + j)); if(!L) continue; for(const c of L){ const d = Math.hypot(px - c[0], py - c[1]); if(d < d1){ d2 = d1; b2 = b; d1 = d; b = c; } else if(d < d2){ d2 = d; b2 = c; } } }
      if(b && b2){ const D = Math.hypot(b[0] - b2[0], b[1] - b2[1]) || 1, e = (d2 * d2 - d1 * d1) / (2 * D), nx = (b[0] - b2[0]) / D, ny = (b[1] - b2[1]) / D;
        const rho = gCl(d1 / (d1 + e + .001)), pw = 2 + flat * 3, slope = pw * Math.pow(rho, pw - 1) * .6, ux = (px - b[0]) / (d1 || 1), uy = (py - b[1]) / (d1 || 1), lit = (ux * lxd + uy * lyd) * slope, h = 1 - Math.pow(rho, pw), cv = 1 - gSm(0, sp * .1, e);
        const k = 1 + rel * (.22 * lit + .12 * (h - .6)); c0 *= k; c1 *= k; c2 *= k;
        c0 += (105 - c0) * cv * .5 * rel; c1 += (22 - c1) * cv * .5 * rel; c2 += (30 - c2) * cv * .5 * rel;
        const dx = (px - b[0]) / (sp * .55), dy = (py - b[1]) / (sp * .55), dd = Math.hypot(dx, dy), tf = Math.exp(-dd * dd / .05) * tuftA; c0 += (165 - c0) * tf * .5; c1 += (40 - c1) * tf * .5; c2 += (42 - c2) * tf * .5;
        const spc = Math.pow(Math.max(0, lit / (1 + flat)), 3) * rel * .55 + Math.exp(-((dx - lxd * .35) ** 2 + (dy - lyd * .35) ** 2) / .012) * rel * .35; c0 += (255 - c0) * spc; c1 += (250 - c1) * spc; c2 += (250 - c2) * spc; }
    }
    out[0] = c0; out[1] = c1; out[2] = c2;
  }, 25, 50, 540, 290);
  const [tl, tx] = gLayer(W, H, S); tx.save(); tx.clip(tp); tx.drawImage(gBlur(tex, .7 * S), 0, 0, GW, GH);
  const vis = gCl(1 - g / 2.1); if(vis > 0){ const vp = []; for(let i = 0; i < 26; i++){ gVes(r, { x: 50 + i * 18 + r() * 10, y: 86, a: Math.PI / 2 + (r() - .5) * .25, len: 130 + r() * 60, w: .8 + r() * .6, wig: .14, steer: 0, taper: .55, branch: .3, depth: 1, fan: .2 }, vp); } gVesPut(tx, W, H, S, vp, .55 * vis, .22 * vis, 3, ()=>"#a52f3c", 1); }
  if(g > 3.4){ const [ml, mx] = gLayer(W, H, S); mx.strokeStyle = "#fff"; mx.lineWidth = 3; for(let i = 0; i < 3; i++){ mx.beginPath(); const y0 = 130 + r() * 90; mx.moveTo(90 + r() * 90, y0); mx.bezierCurveTo(200, y0 + (r() - .5) * 60, 330, y0 + (r() - .5) * 60, 440 + r() * 50, y0 + (r() - .5) * 40); mx.stroke(); } gPut(tx, gBlur(ml, 2.5 * S), "screen", .3); }
  const eg = tx.createRadialGradient(280, 160, 100, 280, 175, 290); eg.addColorStop(0, "rgba(0,0,0,0)"); eg.addColorStop(1, "rgba(70,12,12,.55)"); tx.globalCompositeOperation = "multiply"; tx.fillStyle = eg; tx.fillRect(0, 0, GW, GH);
  const hg = tx.createLinearGradient(0, 90, 0, 170); hg.addColorStop(0, "rgba(255,255,255,.18)"); hg.addColorStop(1, "rgba(255,255,255,0)"); tx.globalCompositeOperation = "screen"; tx.fillStyle = hg; tx.fillRect(0, 0, GW, GH); tx.restore();
  gPut(x, gBlur(tl, 1 * S)); gPut(x, tl, "source-over", .55);
  // Lidkante oben mit Wimpern, unscharf
  const [ml, mlx] = gLayer(W, H, S); mlx.strokeStyle = gMix(skin, "#b9786a", .5); mlx.lineWidth = 13; mlx.lineCap = "round"; mlx.beginPath(); mlx.moveTo(40, 90); mlx.quadraticCurveTo(280, 50, 520, 90); mlx.stroke();
  mlx.fillStyle = "rgba(240,225,200,.7)"; for(let i = 0; i < 26; i++){ const t = (i + .5) / 26; mlx.beginPath(); mlx.arc(60 + t * 440, 93 - Math.sin(t * Math.PI) * 30, 1, 0, 7); mlx.fill(); }
  gPut(x, gBlur(ml, 1.8 * S)); gPut(x, gLashes(W, H, S, r, [[40, 86], [170, 56], [390, 56], [520, 86]], { n: 38, len: 60, up: true, w: 3, off: 3, spread: .9, curl: .14, t0: .02, t1: .98, soft: 3.6 }));
  gGloss(x, W, H, S, r, [70, 110, 490, 250], 10 + g * 6, .5);
  gFinish(x, W, H, S, r);
}

/* 6 Blepharitis: Lidrand des Oberlids, nah */
function gpBleph(x, W, H, S, g, r, o){
  const skin = gSkinPick(r), T = 15 + g * 5.5, ym = xx=>128 + 24 * Math.pow((xx - 280) / 280, 2);
  // Bulbus unten, unscharf
  const [bl, bx] = gLayer(W, H, S); bx.drawImage(gScleraTex(W, H, S, r, gMix("#eee7dc", "#eecfc8", g / 4 * .5)), 0, 0, GW, GH);
  const bp = []; for(let i = 0; i < 10; i++) gVes(r, { x: r() * GW, y: 150 + r() * 40, a: Math.PI / 2 + (r() - .5), len: 60 + r() * 80, w: 1 + g * .3, wig: .4, steer: 0, taper: .6, branch: .2, depth: 1 }, bp); gVesPut(bx, W, H, S, bp, .45 + g * .08, .15);
  bx.drawImage(gIrisTex(W, H, S, r, 280, 480, 200, gIrisPal(r), .3), 0, 0, GW, GH); gCornea(bx, W, H, S, r, 280, 480, 200, "#eee7dc");
  const [ml0, mx0] = gLayer(W, H, S); mx0.strokeStyle = "#3a1a12"; mx0.lineWidth = 26; mx0.beginPath(); for(let xx = -10; xx <= 570; xx += 10) mx0.lineTo(xx, ym(xx) + T + 6); mx0.stroke(); gPut(bx, gBlur(ml0, 9 * S), "multiply", .55);
  bx.strokeStyle = "rgba(255,255,255,.55)"; bx.lineWidth = 2; bx.beginPath(); for(let xx = -10; xx <= 570; xx += 10) bx.lineTo(xx, ym(xx) + T + 3); bx.stroke();
  gPut(x, gBlur(bl, 3.5 * S));
  // Haut mit Poren und Fältchen
  const [ll, lx] = gLayer(W, H, S); lx.drawImage(gSkinTex(W, H, S, r, skin, g / 4 * .25), 0, 0, GW, GH);
  const pn = gNoise(r, 1.6), pores = gPix(W, H, S, (px, py, out)=>{ const v = pn(px, py); out[0] = out[1] = out[2] = 255 - gSm(.8, .95, v) * 45; }, 0, 0, GW, 160); lx.save(); lx.setTransform(1, 0, 0, 1, 0, 0); lx.globalCompositeOperation = "multiply"; lx.globalAlpha = .4; lx.drawImage(pores, 0, 0); lx.restore();
  const hl = lx.createLinearGradient(0, 70, 0, 150); hl.addColorStop(0, "rgba(255,240,230,0)"); hl.addColorStop(.7, "rgba(255,240,230,.18)"); hl.addColorStop(1, "rgba(120,60,45,.12)"); lx.fillStyle = hl; lx.fillRect(0, 0, GW, 160);
  const eg = lx.createLinearGradient(0, 50, 0, 150); eg.addColorStop(0, "rgba(200,70,65,0)"); eg.addColorStop(1, `rgba(200,70,65,${g * .08})`); lx.fillStyle = eg; lx.fillRect(0, 0, GW, 160);
  const lidP = new Path2D(); lidP.moveTo(-5, -5); lidP.lineTo(-5, ym(0) + T); for(let xx = 0; xx <= 560; xx += 14) lidP.lineTo(xx, ym(xx) + T); lidP.lineTo(565, -5); lidP.closePath();
  lx.fillStyle = "#000"; lx.globalCompositeOperation = "destination-in"; lx.fill(lidP); lx.globalCompositeOperation = "source-over";
  const mc = gMix("#cf9c88", "#c2433f", g / 4);
  for(let xx = 0; xx <= 560; xx += 2){ const y0 = ym(xx), grd = lx.createLinearGradient(0, y0 - 6, 0, y0 + T); grd.addColorStop(0, gA(mc, 0)); grd.addColorStop(.22, gMix(mc, "#f2cfc2", .32)); grd.addColorStop(.5, mc); grd.addColorStop(.82, gMix(mc, "#8a2f2c", .3)); grd.addColorStop(1, gMix(mc, "#6e2422", .5)); lx.fillStyle = grd; lx.fillRect(xx, y0 - 6, 2.4, T + 6); }
  if(g > 1.4){ const tp = []; for(let i = 0; i < (g - 1.2) * 10; i++){ const sx = r() * 560; gVes(r, { x: sx, y: ym(sx) + T * (.15 + r() * .65), a: (r() < .5 ? 0 : Math.PI) + (r() - .5) * .7, len: 16 + r() * 30, w: .6 + r() * .5, wig: 1, steer: 0, taper: .3, branch: .3, depth: 1 }, tp); } const [vl, vx] = gLayer(W, H, S); gDrawVes(vx, tp, ()=>"#9c1d27"); lx.save(); lx.setTransform(1, 0, 0, 1, 0, 0); lx.globalCompositeOperation = "multiply"; lx.globalAlpha = .45 + g * .08; lx.drawImage(gBlur(vl, .7 * S), 0, 0); lx.restore(); }
  for(let i = 0; i < 28; i++){ const xx = 12 + i * 20 + r() * 6, y0 = ym(xx) + T * .8; lx.fillStyle = "rgba(90,40,35,.5)"; lx.beginPath(); lx.ellipse(xx, y0, 1.6, 1.2, 0, 0, 7); lx.fill();
    if(r() < (g - 1.2) / 3){ lx.fillStyle = "rgba(240,225,175,.85)"; lx.beginPath(); lx.ellipse(xx, y0, 2.3, 1.7, 0, 0, 7); lx.fill(); } }
  gPut(x, gBlur(ll, .8 * S));
  // Wimpern (gebogen, in Büscheln, mit Glanz) und Krusten
  const [wl, wx] = gLayer(W, H, S), [kl, kx] = gLayer(W, H, S), nL = Math.round(50 - g * 3); let i = 0;
  while(i < nL){ const clump = 1 + Math.floor(r() * 3), xx0 = 6 + (i + r() * .7) / nL * 548, tip = (r() - .5) * 40, mat = g > 3 && r() < (g - 3) * .8;
    for(let k = 0; k < clump && i < nL; k++, i++){
      const xx = xx0 + (r() - .5) * 7, y0 = ym(xx) + T * (.18 + r() * .14), dx = (xx - 280) / 700 + (r() - .5) * .22, len = 48 + r() * 50, curl = tip + (r() - .5) * 14 + (mat ? -tip * .6 : 0), sh = .5 + r() * .5;
      wx.fillStyle = `rgba(${22 + sh * 14},${14 + sh * 10},${10 + sh * 6},.97)`; gLash(wx, xx, y0, dx, 1, len, curl, 3 + r() * .8);
      wx.strokeStyle = "rgba(255,240,225,.22)"; wx.lineWidth = .6; wx.beginPath(); for(let q = 1; q < 8; q++){ const t = q / 10, u = 1 - t, ex = xx + dx * len - curl, ey = y0 + len, cx = xx + dx * len * .55, cy = y0 + len * .55; wx.lineTo(u * u * xx + 2 * u * t * cx + t * t * ex - .7, u * u * y0 + 2 * u * t * cy + t * t * ey); } wx.stroke();
      if(r() < g / 4.4){ const cy = y0 + 5 + r() * 8, rx = 3.2 + g * .7 + r() * 1.5, cxx = xx + dx * (cy - y0); kx.fillStyle = `rgba(232,216,170,${.18 + g * .05})`; kx.beginPath(); kx.ellipse(cxx, cy, rx, 1.8 + g * .35, (r() - .5) * .3, 0, 7); kx.fill(); kx.strokeStyle = `rgba(245,235,205,${.22 + g * .05})`; kx.lineWidth = .8; kx.beginPath(); kx.ellipse(cxx, cy + .6, rx * .9, 1.4 + g * .3, (r() - .5) * .3, .2, 2.9); kx.stroke();
        for(let q = 0; q < 2 + g; q++){ kx.fillStyle = `rgba(${222 + r() * 25},${200 + r() * 25},${145 + r() * 35},${.3 + r() * .3})`; kx.beginPath(); kx.ellipse(cxx + (r() - .5) * rx * 2, cy + (r() - .5) * 5, 1 + r() * 2, .7 + r() * 1.2, r() * 3, 0, 7); kx.fill(); } }
      if(r() < g / 6) for(let q = 0; q < 1 + g; q++){ const t = .15 + r() * .6; kx.fillStyle = `rgba(236,222,178,${.45 + r() * .3})`; kx.beginPath(); kx.ellipse(xx + dx * len * t - curl * t * t, y0 + len * t, 1.2 + r() * 1.6, .8 + r(), r() * 3, 0, 7); kx.fill(); }
    }
    if(mat){ for(let q = 0; q < 5; q++){ kx.fillStyle = `rgba(${215 + r() * 25},${190 + r() * 25},${125 + r() * 30},${.35 + r() * .3})`; kx.beginPath(); kx.ellipse(xx0 + tip * .15 + (r() - .5) * 10, ym(xx0) + T * .3 + 16 + r() * 12, 3 + r() * 5, 2 + r() * 3, r() * 3, 0, 7); kx.fill(); } }
  }
  gPut(x, gBlur(wl, 1 * S)); gPut(x, gBlur(kl, .7 * S));
  gFinish(x, W, H, S, r);
}

/* 7 Epitheliale Mikrozysten: Retroillumination */
function gpCysts(x, W, H, S, g, r, o){
  x.fillStyle = "#0b0604"; x.fillRect(0, 0, GW, GH);
  const cx = 280, cy = 175, Rp = 162, pal = G_IRIS[1];
  const [il, ilx] = gLayer(W, H, S); ilx.drawImage(gIrisTex(W, H, S, r, cx, cy, 330, pal, .49), 0, 0, GW, GH); gPut(x, gBlur(il, 2.5 * S), "source-over", .28);
  const nF = gFbm(r, 46, 4), lx0 = cx - 40, ly0 = cy - 30, glow = gPix(W, H, S, (px, py, out)=>{ const d = Math.hypot(px - cx, py - cy) / Rp; if(d > 1.02){ out[3] = 0; return; }
      const f = (nF(px, py) - .5), e = Math.hypot(px - lx0, py - ly0) / (Rp * 1.4), t = gCl(d * d * .55 + e * .45 + f * .3);
      out[0] = 245 - t * 110 + f * 30; out[1] = 152 - t * 100 + f * 26; out[2] = 78 - t * 55 + f * 10; out[3] = 255 * gSm(1.02, .965, d); }, cx - Rp - 5, cy - Rp - 5, cx + Rp + 5, cy + Rp + 5);
  gPut(x, gBlur(glow, .9 * S));
  const N = Math.round(2.6 * g * g * g + 6 * g + (g > .2 ? 1 : 0)), [cl, c2] = gLayer(W, H, S);
  for(let i = 0; i < N; i++){ const a = r() * Math.PI * 2, d = Math.sqrt(r()) * Rp * .94, px = cx + Math.cos(a) * d, py = cy + Math.sin(a) * d, rr = 1.1 + r() * 1.2;
    c2.fillStyle = "rgba(255,236,196,.9)"; c2.beginPath(); c2.arc(px + rr * .3, py + rr * .3, rr, 0, 7); c2.fill();
    c2.fillStyle = "rgba(80,24,8,.75)"; c2.beginPath(); c2.arc(px - rr * .45, py - rr * .45, rr * .75, 0, 7); c2.fill(); }
  gPut(x, gBlur(cl, .8 * S), "source-over", .95);
  const [hl, hx] = gLayer(W, H, S); hx.fillStyle = "#fff"; hx.beginPath(); hx.ellipse(cx + 75, cy - 92, 5, 8, -.4, 0, 7); hx.fill(); gPut(x, gBlur(hl, 2.5 * S), "screen", .7); gPut(x, hl, "screen", .5);
  gFinish(x, W, H, S, r, .4, 7);
}

/* 8 Endothel-Polymegethismus: Spiegelmikroskopie */
function gpPoly(x, W, H, S, g, r, o){
  const sp = 24, hs = sp, grid = new Map(), key = (i, j)=>i + "," + j, add = p=>{ const k = key(Math.floor(p[0] / hs), Math.floor(p[1] / hs)); if(!grid.has(k)) grid.set(k, []); grid.get(k).push(p); };
  const pts = [];
  for(let y = -sp, row = 0; y < GH + sp; y += sp * .866, row++) for(let xx = -sp + (row % 2) * sp / 2; xx < GW + sp; xx += sp){
    if(r() < .06 * g) continue; const j = sp * (.1 + .07 * g); pts.push([xx + (r() - .5) * 2 * j, y + (r() - .5) * 2 * j]);
    if(r() < .055 * g) pts.push([xx + (r() - .5) * sp * .7, y + (r() - .5) * sp * .7]); }
  const big = []; for(let i = 0; i < Math.round(g * g * 2.2); i++) big.push([r() * GW, r() * GH, sp * (.9 + g * .2 + r() * .4)]);
  for(const p of pts){ let keep = true; for(const b of big){ const d = Math.hypot(p[0] - b[0], p[1] - b[1]); if(d < b[2]){ keep = false; break; } } if(keep) add(p); }
  for(const b of big) add([b[0], b[1]]);
  const nG = gNoise(r, 1.3), nB = gFbm(r, 70, 3), nC = gNoise(r, 6), cv = new Map(), band = (px, py)=>Math.exp(-Math.pow((py - 175 - (px - 280) * .3) / 125, 2));
  const tex = gPix(W, H, S, (px, py, out)=>{
    const gx = Math.floor(px / hs), gy = Math.floor(py / hs); let d1 = 1e9, d2 = 1e9, b = null, b2 = null;
    for(let i = -2; i <= 2; i++) for(let j = -2; j <= 2; j++){ const L = grid.get(key(gx + i, gy + j)); if(!L) continue; for(const c of L){ const d = Math.hypot(px - c[0], py - c[1]); if(d < d1){ d2 = d1; b2 = b; d1 = d; b = c; } else if(d < d2){ d2 = d; b2 = c; } } }
    if(b && !cv.has(b)) cv.set(b, (r() - .5) * .14);
    const e = b2 ? gSm(.35, 1.7, (d2 * d2 - d1 * d1) / (2 * Math.hypot(b[0] - b2[0], b[1] - b2[1]))) : 1, v = (.58 + (b ? cv.get(b) : 0) + (nB(px, py) - .5) * .14 + (nC(px, py) - .5) * .08) * (.3 + .78 * e) + (nG(px, py) - .5) * .12;
    const L = gCl(v * (.34 + .76 * band(px, py)), 0, 1.2) * 232; out[0] = L * 1.02 + 6; out[1] = L * .98 + 4; out[2] = L * .9;
  });
  gPut(x, gBlur(tex, 1.1 * S)); gPut(x, tex, "source-over", .45);
  gFinish(x, W, H, S, r, .45, 16, 0);
}

/* Platzhalter und verzögertes Malen (nur sichtbare Bilder, eins pro Frame) */
const gImg = (k, g, seed, o = {}, big)=>`<canvas class="gimg" width="${big ? 720 : 336}" height="${big ? 450 : 210}" data-k="${k}" data-gr="${g}" data-s="${seed}" data-o="${o.ort || ""}" data-e="${o.eye || ""}" role="img" aria-label="Übungsbild"></canvas>`;
let gQueue = [], gBusy = false, gIO = null;
function gPaint(cv){
  if(cv.dataset.done) return; cv.dataset.done = "1";
  const b = GRADING.find(z=>z.k === cv.dataset.k), x = b && g2d(cv); if(!x) return;
  const W = cv.width, H = cv.height, S = W / GW, o = { ort: cv.dataset.o || b.ort[0], eye: cv.dataset.e || "R" };
  if(b.k === "bul"){ o.flipX = (o.eye === "R") === (o.ort === "temporal"); o.nasal = o.ort === "nasal"; }
  try { x.save(); x.setTransform(S, 0, 0, S, 0, 0); b.paint(x, W, H, S, +cv.dataset.gr, gRng(+cv.dataset.s * 7919 + 13), o); x.restore(); } catch(e){ console.warn("Grading-Bild", e); }
}
function gPump(){
  if(gBusy) return; gBusy = true;
  const next = window.requestAnimationFrame ? f=>window.requestAnimationFrame(f) : f=>setTimeout(f, 16);
  const step = ()=>{ const cv = gQueue.shift(); if(!cv){ gBusy = false; return; } if(cv.isConnected) gPaint(cv); next(step); };
  next(step);
}
function gPaintAll(root){
  const list = [...root.querySelectorAll("canvas.gimg:not([data-done])")]; if(!list.length) return;
  if("IntersectionObserver" in window){
    if(!gIO) gIO = new IntersectionObserver(es=>es.forEach(e=>{ if(e.isIntersecting){ gIO.unobserve(e.target); gQueue.push(e.target); gPump(); } }), { rootMargin: "250px" });
    list.forEach(c=>gIO.observe(c));
  } else { gQueue.push(...list); gPump(); }
}
const GRADES = ["normal", "sehr gering", "gering", "mäßig", "schwer"];
const GRADING = [
  { k: "bul", paint: gpBulbar, t: "Bindehautrötung (bulbär)", view: "Diffuse Beleuchtung, geringe Vergrößerung", look: "Anzahl und Dicke der Gefäße, Farbe der Sklera", cause: "Reizung, Trockenheit, Sauerstoffmangel, Pflegemittel, Allergie, Infektion",
    st: ["wenige feine Gefäße, Sklera weiß", "etwas mehr Gefäße, Sklera noch weiß", "deutlich mehr und dickere Gefäße, Sklera leicht rosa", "viele dicke Gefäße, Sklera rosa", "dichtes Gefäßnetz, Sklera rot"], ort: ["temporal", "nasal"] },
  { k: "lim", paint: gpLimbal, t: "Limbusrötung", view: "Diffuse oder direkte Beleuchtung, mittlere Vergrößerung", look: "Rötung und Gefäße direkt am Limbus, ringsum oder in einem Bereich", cause: "Sauerstoffmangel, mechanische Reizung durch die Linse, Entzündung",
    st: ["kaum Gefäße am Limbus", "einzelne feine Gefäße", "schmaler roter Saum", "deutlicher roter Ring", "breiter, kräftig roter Ring"], ort: ["oben", "unten", "ringsum"] },
  { k: "sta", paint: gpStain, t: "Hornhautstippung (Staining)", view: "Fluoreszein, Kobaltblaufilter, Gelbfilter", look: "Anzahl, Größe und Ausdehnung der grünen Punkte, ob sie zusammenfließen", cause: "Austrocknung, Pflegemittel, mechanische Reizung, Sauerstoffmangel",
    st: ["keine Stippen", "einzelne Pünktchen", "mehrere Pünktchen in einem Bereich", "viele Punkte, teils zusammenfließend", "großflächig, zusammenfließend"], ort: ["unten", "zentral", "oben"] },
  { k: "neo", paint: gpNeo, t: "Hornhaut-Neovaskularisation", view: "Direkte Beleuchtung oder Grünfilter, mittlere Vergrößerung", look: "Wie weit und wie viele Gefäße vom Limbus in die Hornhaut wachsen", cause: "Chronischer Sauerstoffmangel, Schlafen mit Linse, chronische Reizung",
    st: ["keine Gefäße in der Hornhaut", "einzelne Gefäßschlingen knapp über dem Limbus", "mehrere Gefäße, etwas weiter hinein", "viele Gefäße, deutlich in die Hornhaut", "dichte Gefäße weit in die Hornhaut"], ort: ["oben", "unten"] },
  { k: "pap", paint: gpPapil, t: "Papilläre Konjunktivitis (Lidinnenseite)", view: "Oberlid ektropionieren, diffuse Beleuchtung, ggf. Fluoreszein", look: "Rötung der tarsalen Bindehaut und Größe der Papillen", cause: "Ablagerungen auf der Linse, mechanische Reizung, Allergie",
    st: ["glatt, feine Gefäße sichtbar", "samtige Oberfläche, Gefäße noch sichtbar", "kleine Papillen, Gefäße verdeckt", "deutliche Papillen, Fläche gerötet", "große Papillen (Riesenpapillen), stark gerötet"], ort: ["Oberlid"] },
  { k: "ble", paint: gpBleph, t: "Blepharitis (Lidrand)", view: "Diffuse Beleuchtung, geringe bis mittlere Vergrößerung", look: "Rötung und Schwellung des Lidrands, Krusten und Schuppen an den Wimpern", cause: "Bakterien, Meibom-Drüsen-Dysfunktion, Hauterkrankungen, Kosmetik",
    st: ["Lidrand unauffällig", "leicht gerötet, einzelne Schüppchen", "gerötet, mehrere Krusten", "geschwollen, viele Krusten", "stark geschwollen und gerötet, Wimpern verklebt"], ort: ["Oberlid"] },
  { k: "mik", paint: gpCysts, t: "Epitheliale Mikrozysten", view: "Retroillumination, hohe Vergrößerung", look: "Anzahl der kleinen Pünktchen im Epithel", cause: "Chronischer Sauerstoffmangel, oft bei Tragen über Nacht",
    st: ["keine oder ganz vereinzelt", "wenige Mikrozysten", "einige Mikrozysten", "viele Mikrozysten", "sehr viele, dicht gestreut"], ort: ["zentral"] },
  { k: "pol", paint: gpPoly, t: "Endothel-Polymegethismus", view: "Spiegelnde Reflexion, hohe Vergrößerung", look: "Wie stark sich Größe und Form der Endothelzellen unterscheiden", cause: "Langjähriger Sauerstoffmangel, CO₂-Stau unter der Linse",
    st: ["gleich große Sechsecke", "leichte Größenunterschiede", "deutliche Größenunterschiede", "stark unterschiedliche Zellen", "sehr unregelmäßiges Mosaik"], ort: ["zentral"] },
];
GRADING.forEach(b=>{ b.draw = (g, seed, o, big)=>gImg(b.k, g, seed, o, big); });
const gAct = g => g < 1.5 ? "keine Maßnahme" : g < 2.5 ? "Verlauf kontrollieren, Ursache klären" : "Handlungsbedarf: Tragepause bzw. Linse, Material oder Pflege ändern, ggf. Augenarzt";
const gWord = g => GRADES[Math.min(4, Math.round(g))];
let gTrain = { n: 0, ok: 0, cur: null };
function gradingView(){
  currentView = "grading"; setTab("lernen");
  app.innerHTML = `<div class="top"><button class="link" id="back">‹ Kontaktlinsenlehre</button></div>
    <div class="qtitle">Kontaktlinsenlehre · Grading</div>
    <h1>Grading nach Efron</h1>
    <p class="lead">Befunde in 5 Stufen von 0 bis 4 einstufen. Die Übungsbilder werden im Gerät berechnet, mit echtem Gefäßverlauf, Licht und Unschärfe wie an der Spaltlampe. Es sind keine Fotos. Auch die Efron-Tafel selbst besteht aus gemalten Bildern. Für die echte Dokumentation nimmst du die Tafel.</p>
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
  gPaintAll(app);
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
    <div class="gbig">${b.draw(g, seed, { ort, eye }, true)}</div>
    <div class="gchips">${steps.map(s=>`<button data-g="${s}">${String(s).replace(".", ",")}</button>`).join("")}</div>
    <div id="gfb"></div>`;
  $("#back").onclick = gradingView;
  app.querySelectorAll("button[data-g]").forEach(x=>x.onclick = ()=>gradingCheck(+x.dataset.g));
  gPaintAll(app);
  window.scrollTo(0,0);
}
function gradingCheck(pick){
  const c = gTrain.cur, b = GRADING.find(x=>x.k === c.k), ok = Math.abs(pick - c.g) <= .5;
  gTrain.n++; if(ok) gTrain.ok++;
  app.querySelectorAll("button[data-g]").forEach(x=>{ x.disabled = true; if(+x.dataset.g === pick) x.classList.add(ok ? "good" : "bad"); });
  const doc = `${c.eye}: ${b.t}, ${c.ort}, Efron ${String(c.g.toFixed(1)).replace(".", ",")} (${gWord(c.g)})`;
  $("#gfb").innerHTML = `<div class="fb ${ok ? "ok" : "no"}" role="status"><strong>${ok ? "Passt." : "Daneben."} Das Bild zeigt Grad ${String(c.g.toFixed(1)).replace(".", ",")} (${gWord(c.g)}).</strong>
      <p>Bis 0,5 Abweichung zählt als richtig, so groß ist der Unterschied auch zwischen zwei Untersuchern.</p></div>
    <div class="tipbox"><b>So dokumentierst du es</b><p style="margin:4px 0 0">${esc(doc)}<br><b>Bewertung:</b> ${esc(gAct(c.g))}</p></div>
    <p class="small" style="margin:12px 0 4px">Zum Vergleich die Stufen 0–4:</p>
    <div class="gstrip">${[0,1,2,3,4].map(i=>`<figure>${b.draw(i, 1000 + i)}<figcaption><b>${i}</b> ${esc(b.st[i])}</figcaption></figure>`).join("")}</div>
    <button class="primary" id="gnext">Nächstes Bild</button>`;
  $("#gnext").onclick = gradingTrain;
  gPaintAll(app);
}

/* ------------------ Start ------------------ */
route();
initSync();
initCardSync();
initDesktop();
updateBadge();
initTour();

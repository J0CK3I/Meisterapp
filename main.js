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
    /* x = weitere Ablenker: bei jedem Durchgang andere Auswahl */
    const all = q.o.map((t,k)=>({t,k})), wrong = q.x && q.x.length ? shuffle(all.filter(o=>o.k !== q.a).concat(q.x.map((t,i)=>({t, k: 100 + i})))).slice(0, q.o.length - 1) : null;
    const order = shuffle(wrong ? [all[q.a], ...wrong] : all);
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
  (typeof LERNBEGLEITER !== "undefined" ? LERNBEGLEITER : []).forEach(b=>list.push({ id: "lb-" + b.id, kind: "lb", fach: b.fach, ph: b.phase || (b.test && getSet(b.test) ? areaOf(getSet(b.test)) : "p1"), title: b.title, sub: b.sub || phaseName(b.phase || "p1"), text: b.text, test: b.test || null, tool: b.tool || null }));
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
    ${f === "Biomedizin" || f === "Kontaktlinsenlehre" ? `<button class="item tentry" id="bfgo"><span class="t"><span class="name">Befunde erkennen und dokumentieren</span><span class="meta">13 Befunde an Bindehaut, Hornhaut und Iris, drei Stufen bis zum Freitext</span></span><span class="badge b-open">Training</span></button>` : ""}
    
    ${byPhase(l).map(g=>`<section class="subject"><h2>${esc(phaseName(g.p.k))}${phaseTag(g.p.k) ? ` <span class="ptag">${phaseTag(g.p.k)}</span>` : ""}</h2><p class="small" style="margin:-4px 0 8px">${esc(g.p.when)}</p>${g.items.map(c=>itemHtml(c)).join("")}</section>`).join("")}
  </section></div>`;
  bindSide();
  $("#back").onclick = lernenHome;
  $("#fcards").onclick = ()=>kartenStart({ fach: f });
  if($("#bfgo")) $("#bfgo").onclick = ()=>{ bfBack = ()=>fachView(f); bfHome(); };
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
    ${c.tool === "befunde" ? `<button class="secondary" id="ctool">Training: Befunde erkennen und dokumentieren</button>` : ""}
    <article class="prose" id="prose">${body}</article>
    <div class="pn">${prev ? `<button class="secondary" data-ch="${prev.id}">‹ ${esc(prev.title)}</button>` : "<span></span>"}${next ? `<button class="secondary" data-ch="${next.id}">${esc(next.title)} ›</button>` : "<span></span>"}</div>
  </section></div>`;
  bindSide();
  $("#back").onclick = ()=>lPhase ? phaseView(lPhase) : fachView(c.fach);
  if(n){ $("#ctest").onclick = ()=>start(n.id); $("#ccards").onclick = ()=>kartenStart({ test: n.id }); }
  if($("#ctool")) $("#ctool").onclick = ()=>{ bfBack = ()=>chapterView(id); bfHome(); };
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

/* ------------------ Befunde erkennen und dokumentieren: gezeichnete Beispiele (Nävus oder Melanom-Verdacht, vorderer Augenabschnitt) ------------------ */
function bfRng(seed){ let a = seed >>> 0; return ()=>{ a = (a + 0x6D2B79F5) >>> 0; let t = a; t = Math.imul(t ^ t >>> 15, t | 1); t ^= t + Math.imul(t ^ t >>> 7, t | 61); return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const bfR1 = v => Math.round(v * 10) / 10, bfDe = v => String(v).replace(".", ","), bfF = v => v.toFixed(1);
let bfUid = 0, bfCur = null, bfStat = { n: 0, ok: 0 }, bfBack = null;
const BF_LOC = { iri: "Iris", bin: "Bindehaut", hh: "Hornhaut" };
const BF_WARN = {
  iri: { gef: "eigene Gefäße im Herd", gr: "größer als 3 mm", hoehe: "erhaben", pup: "Pupillenverziehung", ect: "Ectropion uveae", aus: "Pigmentaussaat", rand: "ausgefranster, unscharfer Rand", farbe: "ungleichmäßige Farbe" },
  bin: { feed: "erweiterte, geschlängelte Ernährungsgefäße", hoehe: "erhaben, knotig", form: "unregelmäßige Form", rand: "unscharfe Begrenzung", farbe: "ungleichmäßige Farbe" },
};
const BF_VES = { iri: "gef", bin: "feed" };
function bfPigF(loc){
  const F = [{ k: "lage", t: "Lage (Uhrzeit, so wie du auf das Auge schaust)", o: [12, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11].map(h=>h + " Uhr"), clock: true }];
  if(loc === "bin") F.push({ k: "abst", t: "Abstand zum Limbus", o: ["limbusnah (bis 1 mm)", "limbusfern (über 2 mm)"] });
  F.push({ k: "gr", t: "Größe (größter Durchmesser, Maßstab im Bild)", o: ["unter 3 mm", "3–5 mm", "über 5 mm"] });
  F.push({ k: "form", t: "Form", o: ["rund", "oval", "unregelmäßig"] });
  F.push({ k: "rand", t: "Begrenzung", o: ["scharf", "unscharf"] });
  F.push({ k: "farbe", t: "Farbe", o: ["einheitlich hellbraun", "einheitlich dunkelbraun", "ungleichmäßig", "kaum pigmentiert"] });
  F.push({ k: "hoehe", t: "Erhabenheit", o: ["flach", "erhaben"] });
  F.push({ k: "bes", t: "Besonderheiten (mehrere möglich)", multi: true, o: (loc === "iri" ? ["eigene Gefäße im Herd", "Pupillenverziehung", "Ectropion uveae", "Pigmentaussaat"] : ["Zysten", "Ernährungsgefäße"]).concat("keine") });
  return F;
}
/* Geometrie der Zeichnungen (viewBox 360 × 240) */
const BF_G = { iri: { cx: 180, cy: 122, R: 84 }, bin: { cx: 180, cy: 122, R: 62 }, hh: { cx: 180, cy: 122, R: 84 } };
const bfClock = (h, d, g)=>{ const t = h / 12 * Math.PI * 2; return [g.cx + Math.sin(t) * d, g.cy - Math.cos(t) * d]; };
function bfMake(seed, forced){
  const r = bfRng(seed), pick = a=>a[Math.floor(r() * a.length)];
  const c = Object.assign({ seed, loc: pick(["iri", "bin"]), sus: r() < .5, eye: r() < .5 ? "R" : "L" }, forced || {});
  const pool = c.loc === "iri" ? ["gr", "hoehe", "pup", "ect", "aus", "rand", "farbe"] : ["hoehe", "form", "rand", "farbe"];
  let w = [];
  if(forced && forced.w) w = forced.w.slice();
  else if(c.sus){ w.push(BF_VES[c.loc]); const k = 1 + Math.floor(r() * 3), p = pool.slice(); while(w.length < k + 1 && p.length) w.push(p.splice(Math.floor(r() * p.length), 1)[0]); }
  const has = x=>w.includes(x);
  if(c.loc === "iri"){ c.gr = has("gr") ? (r() < .55 ? 1 : 2) : 0; c.size = [1.7 + r() * .7, 3.6 + r() * .9, 5.6 + r() * .9][c.gr]; }
  else { c.gr = r() < .3 ? 0 : r() < .75 ? 1 : 2; c.size = [1.7 + r() * .7, 3.6 + r() * .9, 5.6 + r() * 1.1][c.gr]; }
  c.form = has("form") ? 2 : (r() < .5 ? 0 : 1);
  c.rand = has("rand") ? 1 : 0;
  c.farbe = has("farbe") ? 2 : ((c.sus || c.loc === "bin") && r() < .15 ? 3 : (r() < .5 ? 0 : 1));
  c.hoehe = has("hoehe") ? 1 : 0;
  c.bes = [];
  if(c.loc === "iri") ["gef", "pup", "ect", "aus"].forEach((x, i)=>{ if(has(x)) c.bes.push(i); });
  if(c.loc === "bin"){ if(!w.length && r() < .7) c.bes.push(0); if(has("feed")) c.bes.push(1); }
  c.rot = r() * Math.PI; c.shape = Array.from({ length: 5 }, (_, j)=>[(r() - .5) * (c.form === 2 ? .7 : .06) / (1 + j * .35), r() * 6.28]);
  const g = BF_G[c.loc], mm = g.R * 2 / 12, Lr = c.size * mm / 2;
  if(c.loc === "bin") c.abst = r() < .7 ? 0 : 1;
  c.hour = pick(c.loc === "bin" ? (c.gr === 0 && c.abst === 0 ? [2, 3, 4, 8, 9, 10] : [3, 9]) : c.gr ? [2, 3, 4, 5, 6, 7, 8, 9, 10] : [1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
  c.lage = c.hour % 12;
  let d;
  if(c.loc === "iri"){ const rp = g.R * .32; d = (has("pup") || has("ect")) ? rp + Lr * .55 : Math.max(rp + Lr + 3, Math.min(g.R - Lr * .6, (rp + g.R) / 2 + 4)); }
  else d = g.R + (c.abst ? 2.6 + r() * 1.2 : .1 + r() * .3) * mm + Lr;
  [c.x, c.y] = bfClock(c.hour, d, g); c.mm = mm; c.rot = c.form === 1 ? Math.atan2(c.y - g.cy, c.x - g.cx) + Math.PI / 2 : c.rot;
  if(c.loc === "bin"){ const want = (c.abst ? 2.6 + r() * 1.2 : .15 + r() * .35) * mm; for(let k = 0; k < 3; k++){ const gap = Math.min(...bfPts(c, Lr).map(p=>Math.hypot(p[0] - g.cx, p[1] - g.cy))) - g.R; d += want - gap; [c.x, c.y] = bfClock(c.hour, d, g); } c.limb = bfR1((Math.min(...bfPts(c, Lr).map(p=>Math.hypot(p[0] - g.cx, p[1] - g.cy))) - g.R) / mm); }
  c.w = w; c.eins = w.length ? 1 : 0;
  return c;
}
/* Umriss: Polarform mit Oberschwingungen, größter Durchmesser = size */
function bfPts(c, R){
  const pts = [], n = 64, ry = c.form === 1 ? 1 / 1.65 : c.form === 2 ? .8 : 1; let mx = 0;
  for(let i = 0; i < n; i++){ const t = i / n * Math.PI * 2; let k = 1; c.shape.forEach(([a, ph], j)=>{ k += a * Math.sin((j + 2) * t + ph); }); const x = Math.cos(t) * k, y = Math.sin(t) * k * ry; pts.push([x, y]); mx = Math.max(mx, Math.hypot(x, y)); }
  const cs = Math.cos(c.rot), sn = Math.sin(c.rot);
  return pts.map(([x, y])=>{ x = x / mx * R; y = y / mx * R; return [c.x + x * cs - y * sn, c.y + x * sn + y * cs]; });
}
const bfBlob = (c, R)=>"M" + bfPts(c, R).map(p=>`${bfF(p[0])},${bfF(p[1])}`).join(" L") + "Z";
function bfInside(c, r, frac){ const a = r() * Math.PI * 2, d = Math.sqrt(r()) * frac; return [c.x + Math.cos(a) * d, c.y + Math.sin(a) * d]; }
/* geschlängeltes Gefäß von A nach B (Korkenzieher) */
function bfWorm(r, x0, y0, x1, y1, amp, waves){
  const n = 28, dx = x1 - x0, dy = y1 - y0, L = Math.hypot(dx, dy) || 1, nx = -dy / L, ny = dx / L, bend = (r() - .5) * L * .35, ph = r() * 6.28; let d = "";
  for(let i = 0; i <= n; i++){ const t = i / n, s = Math.sin(t * Math.PI) * bend + Math.sin(t * waves * Math.PI * 2 + ph) * amp * (.6 + .4 * Math.sin(t * Math.PI)); d += (i ? " L" : "M") + `${bfF(x0 + dx * t + nx * s)},${bfF(y0 + dy * t + ny * s)}`; }
  return d;
}
const bfVessel = (d, w, a = 1)=>`<path d="${d}" fill="none" stroke="#7d1418" stroke-width="${bfF(w + .8)}" stroke-linecap="round" stroke-linejoin="round" opacity="${a * .55}"/><path d="${d}" fill="none" stroke="#c8282c" stroke-width="${bfF(w)}" stroke-linecap="round" stroke-linejoin="round" opacity="${a}"/><path d="${d}" fill="none" stroke="#ff8a7a" stroke-width="${bfF(Math.max(.4, w * .28))}" stroke-linecap="round" opacity="${a * .55}"/>`;
function bfLesion(c, id, R, pal, extra, over){
  const r = bfRng(c.seed * 31 + 7), path = bfBlob(c, R), col = pal[c.farbe];
  let s = "";
  if(c.hoehe) s += `<path d="${bfBlob(c, R * 1.04)}" fill="#000" opacity=".38" transform="translate(${bfF(R * .1)},${bfF(R * .14)})" filter="url(#bl${id})"/>`;
  let fill = `<path d="${path}" fill="${col}"/>`;
  if(c.farbe === 2) for(let i = 0; i < 7; i++){ const [x, y] = bfInside(c, r, R * .75); fill += `<ellipse cx="${bfF(x)}" cy="${bfF(y)}" rx="${bfF(R * (.2 + r() * .3))}" ry="${bfF(R * (.15 + r() * .25))}" fill="${pal[4 + (i % 3)]}" opacity=".85" transform="rotate(${Math.round(r() * 180)} ${bfF(x)} ${bfF(y)})"/>`; }
  fill += extra || "";
  if(c.hoehe) fill += `<path d="${path}" fill="url(#hl${id})"/>`;
  else fill += `<path d="${path}" fill="none" stroke="${pal[1]}" stroke-width=".8" opacity="${c.rand ? 0 : .35}"/>`;
  s += `<g clip-path="url(#lc${id})"${c.rand ? ` filter="url(#bu${id})"` : ""}>${fill}</g>${over ? `<g clip-path="url(#lc${id})">${over}</g>` : ""}`;
  return { s, defs: `<clipPath id="lc${id}"><path d="${bfBlob(c, R * (c.rand ? 1.25 : 1))}"/></clipPath>
    <radialGradient id="hl${id}" cx="35%" cy="30%" r="75%"><stop offset="0" stop-color="#fff" stop-opacity=".45"/><stop offset=".45" stop-color="#fff" stop-opacity=".08"/><stop offset="1" stop-color="#000" stop-opacity=".25"/></radialGradient>
    <filter id="bl${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${bfF(R * .12 + 1)}"/></filter>
    <filter id="bu${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${bfF(Math.max(1.6, R * .1))}"/></filter>` };
}
function bfEye(c, g, irisCol, inner){
  const id = ++bfUid, r = bfRng(c.seed * 17 + 5), ra = Math.atan2(c.y - g.cy, c.x - g.cx) + Math.PI, uy = c.loc === "bin" ? -18 : -40, ly = c.loc === "bin" ? 262 : 286;
  let lash = ""; for(let i = 0; i < 30; i++){ const t = .06 + i / 30 * .88, x = (1 - t) * (1 - t) * 8 + 2 * (1 - t) * t * 180 + t * t * 352, y = (1 - t) * (1 - t) * 128 + 2 * (1 - t) * t * uy + t * t * 122; lash += `<path d="M${bfF(x)},${bfF(y - 1)} q${bfF((t - .5) * 10)},-9 ${bfF((t - .5) * 16 + (r() - .5) * 4)},-${bfF(13 + r() * 5)}" stroke="#2c1f18" stroke-width="1.3" fill="none" stroke-linecap="round"/>`; }
  let fib = ""; for(let i = 0; i < 72; i++){ const a = i / 72 * Math.PI * 2 + r() * .04, r0 = g.R * .34, r1 = g.R * (.9 + r() * .08); fib += `<line x1="${bfF(g.cx + Math.cos(a) * r0)}" y1="${bfF(g.cy + Math.sin(a) * r0)}" x2="${bfF(g.cx + Math.cos(a) * r1)}" y2="${bfF(g.cy + Math.sin(a) * r1)}" stroke="${i % 2 ? "#ffffff" : "#1f2a33"}" stroke-opacity="${i % 2 ? .16 : .12}" stroke-width="${bfF(.8 + r() * 1.2)}"/>`; }
  let col = ""; for(let i = 0; i <= 40; i++){ const a = i / 40 * Math.PI * 2, rr = g.R * (.5 + (i % 2 ? .03 : -.02)); col += (i ? " L" : "M") + `${bfF(g.cx + Math.cos(a) * rr)},${bfF(g.cy + Math.sin(a) * rr)}`; }
  let scl = ""; for(let i = 0; i < 8; i++){ const left = i % 2, x0 = left ? 30 + r() * 40 : 290 + r() * 40, y0 = 100 + r() * 50; scl += `<path d="M${bfF(x0)},${bfF(y0)} q${bfF(left ? 25 : -25)},${bfF((r() - .5) * 20)} ${bfF(left ? 50 + r() * 25 : -50 - r() * 25)},${bfF((r() - .5) * 26)}" stroke="#d98b86" stroke-width=".8" fill="none" opacity=".8"/>`; }
  const mm = g.R * 2 / 12;
  return `<svg viewBox="0 0 360 240" xmlns="http://www.w3.org/2000/svg" role="img" aria-label="${BF_LOC[c.loc]}, ${c.eye === "R" ? "rechtes" : "linkes"} Auge">
    <defs><clipPath id="ac${id}"><path d="M8,128 Q180,${uy} 352,122 Q180,${ly} 8,128Z"/></clipPath>
      <radialGradient id="ig${id}"><stop offset=".3" stop-color="${irisCol[0]}"/><stop offset=".85" stop-color="${irisCol[1]}"/><stop offset="1" stop-color="${irisCol[2]}"/></radialGradient>
      <radialGradient id="sg${id}" cx="50%" cy="50%" r="60%"><stop offset=".5" stop-color="#f8f4ee"/><stop offset="1" stop-color="#e6d6cc"/></radialGradient>${inner.defs || ""}</defs>
    <rect width="360" height="240" fill="#e2b496"/>
    <g clip-path="url(#ac${id})"><rect width="360" height="240" fill="url(#sg${id})"/>${scl}${inner.sclera || ""}
      <circle cx="${g.cx}" cy="${g.cy}" r="${g.R}" fill="url(#ig${id})"/>${fib}<path d="${col}Z" fill="none" stroke="#ffffff" stroke-opacity=".22" stroke-width="2"/>
      ${inner.iris || ""}${inner.pupil || `<circle cx="${g.cx}" cy="${g.cy}" r="${bfF(g.R * .32)}" fill="#0b0b0c"/>`}${inner.top || ""}
      <circle cx="${g.cx}" cy="${g.cy}" r="${g.R + 1}" fill="none" stroke="#3b3f44" stroke-opacity=".35" stroke-width="3"/>
      <ellipse cx="${bfF(g.cx + Math.cos(ra) * g.R * .5)}" cy="${bfF(g.cy + Math.sin(ra) * g.R * .5)}" rx="${bfF(g.R * .06)}" ry="${bfF(g.R * .09)}" fill="#fff" opacity=".8"/></g>
    <path d="M8,128 Q180,${uy} 352,122" fill="none" stroke="#b07a62" stroke-width="5"/><path d="M8,128 Q180,${ly} 352,122" fill="none" stroke="#c38c74" stroke-width="4"/>${lash}
    <g font-family="sans-serif" font-size="10" fill="#4a3428" class="bfscale"><line x1="296" y1="226" x2="${bfF(296 + 2 * mm)}" y2="226" stroke="#4a3428" stroke-width="2"/><text x="${bfF(296 + mm)}" y="219" text-anchor="middle">2 mm</text><text x="8" y="232" font-size="11">${c.eye}</text></g></svg>`;
}
function bfIris(c){
  const g = BF_G.iri, r = bfRng(c.seed * 19 + 11), R = c.size * c.mm / 2, pal = ["#a8723f", "#4e2e1a", "#7e522f", "#d8c0a6", "#35200f", "#b98a5c", "#5c3a22"];
  const irisCol = [["#a3b7c4", "#6f8ba0", "#3b5263"], ["#b3bd8e", "#7f9160", "#455233"], ["#b8c0c4", "#8a979e", "#4b565c"]][Math.floor(r() * 3)];
  let over = "", top = "", pupil = "";
  const rp = g.R * .32, a = Math.atan2(c.y - g.cy, c.x - g.cx);
  if(c.bes.includes(0)){ const pts = bfPts(c, R * .98); for(let i = 0; i < 6; i++){ const p0 = pts[Math.floor(r() * pts.length)], [x1, y1] = bfInside(c, r, R * .45); over += bfVessel(bfWorm(r, p0[0], p0[1], x1, y1, 1.4, 3 + r() * 2), 1.2 + r() * .5);
      const [x2, y2] = bfInside(c, r, R * .7); over += bfVessel(bfWorm(r, x1, y1, x2, y2, .9, 2), .7); } }
  const L = bfLesion(c, ++bfUid, R, pal, "", over);
  const iris = `<g clip-path="url(#ia${bfUid})">${L.s}</g>`;
  if(c.bes.includes(1)){ let d = ""; for(let i = 0; i <= 48; i++){ const t = i / 48 * Math.PI * 2; const da = Math.atan2(Math.sin(t - a), Math.cos(t - a)), k = 1 + .32 * Math.exp(-da * da / .18); d += (i ? " L" : "M") + `${bfF(g.cx + Math.cos(t) * rp * k)},${bfF(g.cy + Math.sin(t) * rp * k)}`; } pupil = `<path d="${d}Z" fill="#0b0b0c"/>`; }
  if(c.bes.includes(2)){ const k = c.bes.includes(1) ? 1.3 : 1.02, p0 = [g.cx + Math.cos(a - .45) * rp * k, g.cy + Math.sin(a - .45) * rp * k], p1 = [g.cx + Math.cos(a + .45) * rp * k, g.cy + Math.sin(a + .45) * rp * k]; top += `<path d="M${bfF(p0[0])},${bfF(p0[1])} A${bfF(rp * k)},${bfF(rp * k)} 0 0 1 ${bfF(p1[0])},${bfF(p1[1])}" stroke="#3a2010" stroke-width="5" fill="none" stroke-linecap="round"/>`; }
  if(c.bes.includes(3)) for(let i = 0; i < 18; i++){ const aa = Math.PI / 2 + (r() - .5) * 2.2, d = rp + 6 + r() * (g.R - rp - 10); top += `<circle cx="${bfF(g.cx + Math.cos(aa) * d)}" cy="${bfF(g.cy + Math.sin(aa) * d)}" r="${bfF(.8 + r() * 1)}" fill="#3a2414" opacity=".9"/>`; }
  const defs = L.defs + `<clipPath id="ia${bfUid}"><path d="M${g.cx - g.R},${g.cy} a${g.R},${g.R} 0 1,0 ${g.R * 2},0 a${g.R},${g.R} 0 1,0 ${-g.R * 2},0 M${bfF(g.cx - rp)},${g.cy} a${bfF(rp)},${bfF(rp)} 0 1,1 ${bfF(rp * 2)},0 a${bfF(rp)},${bfF(rp)} 0 1,1 ${bfF(-rp * 2)},0" clip-rule="evenodd"/></clipPath>`;
  return bfEye(c, g, irisCol, { defs, iris, top, pupil });
}
function bfBin(c){
  const g = BF_G.bin, r = bfRng(c.seed * 23 + 17), R = c.size * c.mm / 2, pal = ["#a8723f", "#4e2e1a", "#7e522f", "#efc4ba", "#35200f", "#b98a5c", "#5c3a22"];
  const irisCol = [["#8e6a48", "#6a4a30", "#3a2817"], ["#a3b7c4", "#6f8ba0", "#3b5263"]][Math.floor(r() * 2)];
  const a = Math.atan2(c.y - g.cy, c.x - g.cx);
  let extra = "", over = "", sclera = "";
  if(c.bes.includes(0)) for(let i = 0; i < 4 + Math.floor(r() * 4); i++){ const [x, y] = bfInside(c, r, R * .65), rr = 1.2 + r() * 1.8; extra += `<circle cx="${bfF(x)}" cy="${bfF(y)}" r="${bfF(rr)}" fill="#fff" fill-opacity=".55" stroke="#fff" stroke-opacity=".9" stroke-width=".6"/>`; }
  if(c.bes.includes(1)){
    const gid = ++bfUid;
    sclera += `<radialGradient id="rf${gid}"><stop offset="0" stop-color="#e2585a" stop-opacity=".45"/><stop offset="1" stop-color="#e2585a" stop-opacity="0"/></radialGradient><circle cx="${bfF(c.x)}" cy="${bfF(c.y)}" r="${bfF(R * 2.1)}" fill="url(#rf${gid})"/>`;
    const n = 4 + Math.floor(r() * 2), pts = bfPts(c, R * .95);
    for(let i = 0; i < n; i++){ const aa = a + (r() - .5) * 1.6, dist = R + 55 + r() * 45, x0 = c.x + Math.cos(aa) * dist, y0 = c.y + Math.sin(aa) * dist * .8, e = pts.reduce((b, p)=>Math.hypot(p[0] - x0, p[1] - y0) < Math.hypot(b[0] - x0, b[1] - y0) ? p : b);
      sclera += bfVessel(bfWorm(r, x0, y0, e[0], e[1], 2.2 + r() * 1.5, 2.5 + r() * 2), 2.4 + r() * 1.2);
      const bx = x0 + (e[0] - x0) * .55, by = y0 + (e[1] - y0) * .55; sclera += bfVessel(bfWorm(r, bx, by, bx + (r() - .5) * 40, by + (r() - .5) * 30, 1.2, 1.5), 1);
      const [x2, y2] = bfInside(c, r, R * .55); over += bfVessel(bfWorm(r, e[0], e[1], x2, y2, 1, 2), 1.3, .95); }
  }
  if(!c.bes.includes(1)){ const tx = -Math.sin(a), ty = Math.cos(a); for(const sgn of [-1, 1]){ const ox = c.x + tx * sgn * R * 1.6, oy = c.y + ty * sgn * R * 1.6; sclera += `<path d="${bfWorm(r, ox - Math.cos(a) * 45, oy - Math.sin(a) * 45, ox + Math.cos(a) * 55, oy + Math.sin(a) * 55, .8, 1.5)}" fill="none" stroke="#d27370" stroke-width=".9" stroke-linecap="round"/>`; } }
  const L = bfLesion(c, ++bfUid, R, pal, extra + (c.farbe === 3 ? `<path d="M${bfF(c.x - R * .6)},${bfF(c.y)} q${bfF(R * .5)},${bfF(-R * .4)} ${bfF(R * 1.2)},${bfF(R * .1)}" stroke="#d26a6a" stroke-width=".8" fill="none"/>` : ""), over);
  return bfEye(c, g, irisCol, { defs: L.defs, sclera: sclera + L.s });
}
/* Zeichnung, optional als Lupen-Ausschnitt um den Befund */
function bfDraw(c, zoom){
  const T = c.t && BF_T[c.t], svg = T && !T.pig ? T.draw(c) : c.loc === "iri" ? bfIris(c) : bfBin(c);
  if(!zoom) return svg;
  const R = c.size * c.mm / 2, g = BF_G[c.loc], a = Math.atan2(c.y - g.cy, c.x - g.cx);
  let w = Math.max(R * 5.5, 120), cx, cy;
  if(c.zoom){ w = c.zoom.w; cx = c.zoom.x; cy = c.zoom.y; } else { const sh = c.loc === "bin" ? R * 1.1 : 0; cx = c.x + Math.cos(a) * sh; cy = c.y + Math.sin(a) * sh; }
  w = Math.min(w, 360); const h = w * 2 / 3; cx = Math.max(w / 2, Math.min(360 - w / 2, cx)); cy = Math.max(h / 2, Math.min(240 - h / 2, cy));
  return svg.replace('viewBox="0 0 360 240"', `viewBox="${bfF(cx - w / 2)} ${bfF(cy - h / 2)} ${bfF(w)} ${bfF(h)}"`).replace('class="bfscale"', 'class="bfscale" display="none"');
}
function bfSide(c){
  const h = c.hour, nasR = h >= 1 && h <= 5, tmpR = h >= 7 && h <= 11, nas = c.eye === "R" ? nasR : tmpR, tmp = c.eye === "R" ? tmpR : nasR;
  return h === 12 ? "oben" : h === 6 ? "unten" : (h <= 2 || h >= 10 ? "oben " : h >= 4 && h <= 8 ? "unten " : "") + (nas ? "nasal" : tmp ? "temporal" : "");
}
function bfDoc(c){
  const F = bfPigF(c.loc), v = k=>F.find(f=>f.k === k).o[c[k]];
  const lage = `${c.loc === "iri" ? "Iris" : "Bindehaut bulbär"}, ${c.hour} Uhr (${bfSide(c)})${c.loc === "bin" ? ", " + (c.abst ? `limbusfern (ca. ${bfDe(c.limb)} mm)` : "limbusnah") : ""}`;
  const bes = c.bes.map(i=>F.find(f=>f.k === "bes").o[i]).join(", ");
  return `${c.eye}: ${lage}; ca. ${bfDe(bfR1(c.size))} mm; ${v("form")}, ${v("rand")} begrenzt, ${v("farbe")}, ${v("hoehe")}${bes ? "; " + bes : ""}.`;
}
function bfAdvice(c){ return c.eins ? "Warnzeichen: Kunden informieren, ohne Diagnose zu stellen. Zeitnah zum Augenarzt schicken, Foto und Befund mitgeben." : "Keine Warnzeichen: Foto mit Datum als Ausgangsbefund, Kunden informieren, Kontrolle vereinbaren und den Befund beim nächsten Augenarztbesuch zeigen lassen. Bei Veränderung früher zum Augenarzt."; }
/* ------------------ weitere Befundarten (Zyste, Pinguecula, Pterygium, Hyposphagma, Arcus, Hornhaut, Iris) ------------------ */
const BF_VORG = ["Doku, Foto, Kontrolle", "ärztlich abklären lassen", "sofort zum Augenarzt"];
const bfAng = h=>h / 12 * Math.PI * 2 - Math.PI / 2;
const bfPol = (g, a, d)=>[g.cx + Math.cos(a) * d, g.cy + Math.sin(a) * d];
const bfXY = p=>`${bfF(p[0])},${bfF(p[1])}`;
/* lokale Koordinaten: u = Abstand vom Hornhautzentrum in Richtung a, v = quer dazu */
const bfUV = (g, a, u, v)=>[g.cx + Math.cos(a) * u - Math.sin(a) * v, g.cy + Math.sin(a) * u + Math.cos(a) * v];
const bfNas = c=>c.eye === "R" ? 3 : 9, bfTmp = c=>c.eye === "R" ? 9 : 3;
const bfInt = (r, a, b)=>a + Math.floor(r() * (b - a + 1));
const bfBlurF = (id, s)=>`<filter id="${id}" x="-50%" y="-50%" width="200%" height="200%"><feGaussianBlur stdDeviation="${bfF(s)}"/></filter>`;
const BF_IRISC = [["#a3b7c4", "#6f8ba0", "#3b5263"], ["#b3bd8e", "#7f9160", "#455233"], ["#b8c0c4", "#8a979e", "#4b565c"], ["#8e6a48", "#6a4a30", "#3a2817"]];
const bfCorneaClip = (id, g, rr)=>`<clipPath id="${id}"><circle cx="${g.cx}" cy="${g.cy}" r="${bfF(rr == null ? g.R : rr)}"/></clipPath>`;
/* Lage auf der Bindehaut wie beim Nävus: Abstand zum Limbus wird nachgemessen */
function bfPlaceBin(c, r, g){
  const mm = c.mm, Lr = c.size * mm / 2; let d = g.R + (c.abst ? 2.6 + r() * 1.2 : .1 + r() * .3) * mm + Lr;
  [c.x, c.y] = bfClock(c.hour, d, g); c.rot = c.form === 1 ? Math.atan2(c.y - g.cy, c.x - g.cx) + Math.PI / 2 : r() * Math.PI;
  const want = (c.abst ? 2.6 + r() * 1.2 : .15 + r() * .35) * mm, gap = ()=>Math.min(...bfPts(c, Lr).map(p=>Math.hypot(p[0] - g.cx, p[1] - g.cy))) - g.R;
  for(let k = 0; k < 3; k++){ d += want - gap(); [c.x, c.y] = bfClock(c.hour, d, g); }
  c.limb = bfR1(gap() / mm);
}
function bfIrisCol(r, brown){ return BF_IRISC[Math.floor(r() * (brown ? 4 : 3))]; }

function bfZyste(c){
  const g = BF_G.bin, r = bfRng(c.seed * 29 + 3), R = c.size * c.mm / 2, id = ++bfUid, a = Math.atan2(c.y - g.cy, c.x - g.cx), path = bfBlob(c, R);
  const tx = -Math.sin(a), ty = Math.cos(a), nx = Math.cos(a), ny = Math.sin(a);
  let under = "", over = "";
  for(let i = 0; i < 2; i++){ const off = (i ? 1 : -1) * R * (.45 + r() * .5), x0 = c.x - nx * R * 1.6 + tx * off, y0 = c.y - ny * R * 1.6 + ty * off, x1 = c.x + nx * R * 3.2 + tx * off * 1.3, y1 = c.y + ny * R * 3.2 + ty * off * 1.3;
    under += bfVessel(bfWorm(r, x0, y0, x1, y1, .7, 1.5), .7, .55); }
  { const off = (r() - .5) * R * .5; over += bfVessel(bfWorm(r, c.x - nx * R * 1.5 + tx * off, c.y - ny * R * 1.5 + ty * off, c.x + nx * R * 3 - tx * off, c.y + ny * R * 3 - ty * off, .5, 1), .55, .65); }
  const hx = c.x - R * .32, hy = c.y - R * .36;
  const s = under + `<path d="${bfBlob(c, R * 1.02)}" fill="#6b5a55" opacity=".22" transform="translate(${bfF(R * .08)},${bfF(R * .16)})" filter="url(#zb${id})"/>
    <path d="${path}" fill="url(#zg${id})" stroke="#aab9c4" stroke-width=".9" stroke-opacity=".9"/>${over}
    <path d="M${bfF(c.x - R * .55)},${bfF(c.y + R * .35)} Q${bfF(c.x)},${bfF(c.y + R * .82)} ${bfF(c.x + R * .55)},${bfF(c.y + R * .35)}" fill="none" stroke="#fff" stroke-width="${bfF(Math.max(.8, R * .08))}" stroke-linecap="round" opacity=".55"/>
    <ellipse cx="${bfF(hx)}" cy="${bfF(hy)}" rx="${bfF(R * .34)}" ry="${bfF(R * .17)}" fill="#fff" opacity=".85" transform="rotate(-32 ${bfF(hx)} ${bfF(hy)})"/><circle cx="${bfF(c.x + R * .28)}" cy="${bfF(c.y - R * .45)}" r="${bfF(Math.max(.7, R * .06))}" fill="#fff" opacity=".9"/>`;
  const defs = `<radialGradient id="zg${id}" cx="45%" cy="42%" r="62%"><stop offset="0" stop-color="#ffffff" stop-opacity=".08"/><stop offset=".72" stop-color="#e9f0f4" stop-opacity=".3"/><stop offset="1" stop-color="#c3d1db" stop-opacity=".8"/></radialGradient>${bfBlurF("zb" + id, R * .12 + 1)}`;
  return bfEye(c, g, bfIrisCol(r, true), { defs, sclera: s });
}
function bfPingu(c){
  const g = BF_G.bin, r = bfRng(c.seed * 37 + 5), id = ++bfUid, a = bfAng(c.hour), mm = c.mm;
  const d0 = g.R + c.gap * mm, L = c.size * mm, H = c.wid * mm / 2, uc = d0 + L / 2, ph = r() * 6.28, pts = [];
  for(let i = 0; i < 56; i++){ const t = i / 56 * Math.PI * 2, ct = Math.cos(t), k = 1 + .06 * Math.sin(3 * t + ph) + .04 * Math.sin(5 * t + ph * 2);
    pts.push(bfUV(g, a, uc - L / 2 * ct * k, H * Math.sin(t) * k * (1 + .3 * ct))); }
  const path = "M" + pts.map(bfXY).join(" L") + "Z", [hx, hy] = bfUV(g, a, uc - L * .08, -H * .38);
  let ves = "";
  for(let i = 0; i < 4; i++){ const sg = i % 2 ? 1 : -1, [x0, y0] = bfUV(g, a, d0 + L + 18 + r() * 25, sg * (H + 4 + r() * 10)), [x1, y1] = bfUV(g, a, d0 + 2 + r() * 4, sg * H * (.5 + r() * .7));
    ves += bfVessel(bfWorm(r, x0, y0, x1, y1, .7, 1.2 + r()), .45 + r() * .25, .6); }
  const s = ves + `<path d="${path}" fill="#e7d38c" opacity=".55" filter="url(#pb${id})"/><path d="${path}" fill="url(#pg${id})" filter="url(#ps${id})"/>
    <ellipse cx="${bfF(hx)}" cy="${bfF(hy)}" rx="${bfF(L * .22)}" ry="${bfF(H * .16)}" fill="#fff" opacity=".22" transform="rotate(${bfF(a * 180 / Math.PI)} ${bfF(hx)} ${bfF(hy)})"/>`;
  const defs = `<radialGradient id="pg${id}" cx="50%" cy="50%" r="55%"><stop offset="0" stop-color="#f3e6b4" stop-opacity=".95"/><stop offset=".7" stop-color="#e8d187" stop-opacity=".9"/><stop offset="1" stop-color="#dcc274" stop-opacity=".5"/></radialGradient>${bfBlurF("pb" + id, 2.4)}${bfBlurF("ps" + id, .7)}`;
  return bfEye(c, g, bfIrisCol(r, true), { defs, sclera: s });
}
function bfPteryg(c){
  const g = BF_G.bin, r = bfRng(c.seed * 41 + 9), id = ++bfUid, a = bfAng(c.hour), mm = c.mm;
  const ua = g.R - c.ext * mm, un = g.R, ub = g.R + 125, hn = c.hn * mm, hb = c.hb * mm, P = (u, v)=>bfXY(bfUV(g, a, u, v));
  const d = `M${P(ub, -hb)} Q${P(un + (ub - un) * .3, -hn * 1.05)} ${P(un, -hn)} C${P(un - (un - ua) * .45, -hn * 1.02)} ${P(ua, -hn * .78)} ${P(ua, 0)} C${P(ua, hn * .78)} ${P(un - (un - ua) * .45, hn * 1.02)} ${P(un, hn)} Q${P(un + (ub - un) * .3, hn * 1.05)} ${P(ub, hb)}Z`;
  let ves = "", vesH = ""; const n = 9 + Math.floor(r() * 4);
  for(let i = 0; i < n; i++){ const f = (i + .5) / n * 2 - 1, [x0, y0] = bfUV(g, a, ub, f * hb * .92), [x1, y1] = bfUV(g, a, ua + (un - ua) * (.22 + r() * .3), f * hn * .5), w = .8 + r() * .6, dd = bfWorm(r, x0, y0, x1, y1, .6, 1.2 + r());
    ves += bfVessel(dd, w, .85); vesH += bfVessel(dd, w * .8, .45); }
  const [s0x, s0y] = bfUV(g, a, ua - .35 * mm, -hn * .75), [s1x, s1y] = bfUV(g, a, ua - .35 * mm, hn * .75), [scx, scy] = bfUV(g, a, ua - .9 * mm, 0);
  const sclera = `<path d="${d}" fill="#e9a8a0" opacity=".55"/><g clip-path="url(#pc${id})">${ves}</g><path d="${d}" fill="none" stroke="#d58c82" stroke-width=".8" opacity=".55"/>`;
  const top = `<g clip-path="url(#cc${id})"><g clip-path="url(#pc${id})"><path d="${d}" fill="#ebe5df" opacity=".8" filter="url(#pf${id})"/>${vesH}</g>${c.stocker ? `<path d="M${bfF(s0x)},${bfF(s0y)} Q${bfF(scx)},${bfF(scy)} ${bfF(s1x)},${bfF(s1y)}" fill="none" stroke="#9a6f3e" stroke-width="1.3" stroke-linecap="round" opacity=".55"/>` : ""}</g>`;
  const defs = `<clipPath id="pc${id}"><path d="${d}"/></clipPath>${bfCorneaClip("cc" + id, g)}${bfBlurF("pf" + id, 1.2)}`;
  return bfEye(c, g, bfIrisCol(r, true), { defs, sclera, top });
}
function bfHypo(c){
  const g = BF_G.bin, r = bfRng(c.seed * 43 + 1), id = ++bfUid, R = c.size * c.mm / 2, path = bfBlob(c, R);
  let patch = ""; for(let i = 0; i < 4; i++){ const [x, y] = bfInside(c, r, R * .55); patch += `<ellipse cx="${bfF(x)}" cy="${bfF(y)}" rx="${bfF(R * (.25 + r() * .25))}" ry="${bfF(R * (.18 + r() * .2))}" fill="${i % 2 ? "#e2363c" : "#8a0b12"}" opacity="${i % 2 ? .3 : .4}" filter="url(#hp${id})"/>`; }
  const tx = -Math.sin(Math.atan2(c.y - g.cy, c.x - g.cx)), ty = Math.cos(Math.atan2(c.y - g.cy, c.x - g.cx));
  let over = ""; for(let i = 0; i < 2; i++){ const off = (i ? .35 : -.25) * R, x0 = c.x - tx * R * 1.3 + ty * off, y0 = c.y - ty * R * 1.3 - tx * off; over += `<path d="${bfWorm(r, x0, y0, c.x + tx * R * 1.3 + ty * off * .4, c.y + ty * R * 1.3 - tx * off * .4, .8, 1.2)}" fill="none" stroke="#7a0c12" stroke-width=".55" opacity=".4"/>`; }
  const sclera = `<g clip-path="url(#hc${id})"><g filter="url(#hb${id})"><path d="${path}" fill="#c4161e" opacity=".93"/>${patch}</g><g clip-path="url(#hl${id})">${over}</g></g>`;
  const rr = g.R + .25 * c.mm;
  const defs = `<clipPath id="hc${id}"><path d="M0,0 H360 V240 H0Z M${bfF(g.cx - rr)},${g.cy} a${bfF(rr)},${bfF(rr)} 0 1,0 ${bfF(rr * 2)},0 a${bfF(rr)},${bfF(rr)} 0 1,0 ${bfF(-rr * 2)},0" clip-rule="evenodd"/></clipPath><clipPath id="hl${id}"><path d="${bfBlob(c, R * .95)}"/></clipPath>${bfBlurF("hb" + id, .6)}${bfBlurF("hp" + id, R * .12 + 2)}`;
  return bfEye(c, g, bfIrisCol(r, true), { defs, sclera });
}
function bfArcus(c){
  const g = BF_G.hh, r = bfRng(c.seed * 61 + 11), id = ++bfUid, mm = c.mm, ro = g.R - c.gap * mm, ri = ro - c.bw * mm, rm = (ro + ri) / 2;
  const circ = rr=>`M${bfF(g.cx - rr)},${g.cy} a${bfF(rr)},${bfF(rr)} 0 1,0 ${bfF(rr * 2)},0 a${bfF(rr)},${bfF(rr)} 0 1,0 ${bfF(-rr * 2)},0`;
  const arc = (a0, a1)=>`M${bfXY(bfPol(g, a0, rm))} A${bfF(rm)},${bfF(rm)} 0 0 1 ${bfXY(bfPol(g, a1, rm))}`;
  const sp = c.span, mask = `<mask id="am${id}"><path d="${arc(-Math.PI / 2 - sp, -Math.PI / 2 + sp)}" stroke="#fff" stroke-width="44" fill="none" filter="url(#ab${id})"/><path d="${arc(Math.PI / 2 - sp * .9, Math.PI / 2 + sp * .9)}" stroke="#fff" stroke-width="44" fill="none" filter="url(#ab${id})"/></mask>`;
  const st = (o, op)=>`<stop offset="${(o / ro).toFixed(3)}" stop-color="#f1f1ee" stop-opacity="${op}"/>`;
  const defs = `<radialGradient id="ag${id}" gradientUnits="userSpaceOnUse" cx="${g.cx}" cy="${g.cy}" r="${bfF(ro)}">${st(ri, 0)}${st(ri + (ro - ri) * .4, .55)}${st(ro - 2, .95)}${st(ro, .92)}</radialGradient>${bfBlurF("ab" + id, 9)}${mask}`;
  const top = `<path d="${circ(ro)} ${circ(ri)}" fill="url(#ag${id})" fill-rule="evenodd"${c.ring ? "" : ` mask="url(#am${id})"`}/>`;
  return bfEye(c, g, bfIrisCol(r, true), { defs, top });
}
function bfNeo(c){
  const g = BF_G.hh, r = bfRng(c.seed * 47 + 13), id = ++bfUid, mm = c.mm, a = bfAng(c.hour), sp = c.span;
  const fr = g.R + 1.1 * mm, f0 = bfPol(g, a - sp * 1.4, fr), f1 = bfPol(g, a + sp * 1.4, fr);
  let sclera = `<path d="M${bfXY(f0)} A${bfF(fr)},${bfF(fr)} 0 0 1 ${bfXY(f1)}" fill="none" stroke="#d9534f" stroke-width="${bfF(2 * mm)}" opacity=".3" filter="url(#nf${id})"/>`;
  for(let i = 0; i < 7; i++){ const t = a + (r() - .5) * 2.6 * sp, [x0, y0] = bfPol(g, t + (r() - .5) * .18, g.R + (4 + r() * 3) * mm), [x1, y1] = bfPol(g, t, g.R + .3 * mm); sclera += bfVessel(bfWorm(r, x0, y0, x1, y1, 1.1, 2), 1 + r() * .5, .85); }
  const n = 8 + Math.floor(r() * 5); let top = "";
  for(let i = 0; i < n; i++){ const t = a + ((i + .5) / n * 2 - 1) * sp + (r() - .5) * .05, depth = (i === Math.floor(n / 2) ? 1 : .35 + r() * .6) * c.depth * mm, fk = .55 + r() * .2;
    const [x0, y0] = bfPol(g, t, g.R + 2), [x1, y1] = bfPol(g, t + (r() - .5) * .03, g.R - depth * fk), w = .45 + r() * .3;
    top += bfVessel(bfWorm(r, x0, y0, x1, y1, .15, 1), w, .9);
    for(const s of [-1, 1]){ const [ex, ey] = bfPol(g, t + s * (.025 + r() * .04), g.R - depth * (.85 + r() * .15)); top += bfVessel(bfWorm(r, x1, y1, ex, ey, .1, 1), w * .6, .8); }
    if(r() < .5){ const [bx, by] = bfPol(g, t, g.R - depth * fk * (.35 + r() * .3)), [ex, ey] = bfPol(g, t + (r() < .5 ? -1 : 1) * (.03 + r() * .03), g.R - depth * fk * (.75 + r() * .3)); top += bfVessel(bfWorm(r, bx, by, ex, ey, .1, 1), w * .55, .75); } }
  const defs = bfCorneaClip("cc" + id, g) + bfBlurF("nf" + id, 3.5);
  return bfEye(c, g, bfIrisCol(r, true), { defs, sclera, top: `<g clip-path="url(#cc${id})">${top}</g>` });
}
function bfNarbe(c){
  const g = BF_G.hh, r = bfRng(c.seed * 53 + 7), id = ++bfUid, R = c.size * c.mm / 2;
  let strands = ""; for(let i = 0; i < 3; i++){ const t = r() * Math.PI * 2, d = R * (.55 + r() * .35); strands += `<ellipse cx="${bfF(c.x + Math.cos(t) * d)}" cy="${bfF(c.y + Math.sin(t) * d)}" rx="${bfF(R * (.35 + r() * .2))}" ry="${bfF(R * (.18 + r() * .1))}" fill="#e3e7e9" opacity=".55" transform="rotate(${Math.round(t * 180 / Math.PI)} ${bfF(c.x + Math.cos(t) * d)} ${bfF(c.y + Math.sin(t) * d)})"/>`; }
  let spots = ""; for(let i = 0; i < 3; i++){ const [x, y] = bfInside(c, r, R * .5); spots += `<ellipse cx="${bfF(x)}" cy="${bfF(y)}" rx="${bfF(R * (.18 + r() * .15))}" ry="${bfF(R * (.12 + r() * .12))}" fill="#c9cfd3" opacity=".45" transform="rotate(${Math.round(r() * 180)} ${bfF(x)} ${bfF(y)})"/>`; }
  const top = `<g filter="url(#nb${id})"><path d="${bfBlob(c, R)}" fill="url(#ng${id})" stroke="#b8c0c5" stroke-width=".7" stroke-opacity=".7"/>${spots}${strands}</g>`;
  const defs = `<radialGradient id="ng${id}" cx="50%" cy="50%" r="55%"><stop offset="0" stop-color="#fbfbfa" stop-opacity="1"/><stop offset=".65" stop-color="#e9ecee" stop-opacity=".93"/><stop offset="1" stop-color="#cfd5d8" stop-opacity=".75"/></radialGradient>${bfBlurF("nb" + id, c.rand ? Math.max(1, R * .18) : .35)}`;
  return bfEye(c, g, bfIrisCol(r, true), { defs, top });
}
function bfInfil(c){
  const g = BF_G.hh, r = bfRng(c.seed * 59 + 3), id = ++bfUid, mm = c.mm, R = c.size * mm / 2, a = Math.atan2(c.y - g.cy, c.x - g.cx);
  const fr = g.R + 1.6 * mm, f0 = bfPol(g, a - .8, fr), f1 = bfPol(g, a + .8, fr);
  let sclera = `<rect width="360" height="240" fill="#ef9f9f" opacity=".1"/><circle cx="${g.cx}" cy="${g.cy}" r="${bfF(fr)}" fill="none" stroke="#bf3445" stroke-width="${bfF(3.4 * mm)}" opacity=".34" filter="url(#if${id})"/><path d="M${bfXY(f0)} A${bfF(fr)},${bfF(fr)} 0 0 1 ${bfXY(f1)}" fill="none" stroke="#bf3445" stroke-width="${bfF(2.6 * mm)}" opacity=".3" filter="url(#if${id})"/>`;
  for(let i = 0; i < 18; i++){ const t = i / 18 * Math.PI * 2 + (r() - .5) * .25, [x0, y0] = bfPol(g, t, g.R + .3 * mm), [x1, y1] = bfPol(g, t + (r() - .5) * .1, g.R + (2.5 + r() * 2.8) * mm); sclera += bfVessel(bfWorm(r, x0, y0, x1, y1, .4, 1), .65 + r() * .35, .75); }
  const top = `<circle cx="${bfF(c.x)}" cy="${bfF(c.y)}" r="${bfF(R * 2.3)}" fill="#e6eaea" opacity=".45" filter="url(#ih${id})"/><path d="${bfBlob(c, R)}" fill="#fbfbf7" opacity=".96" filter="url(#ic${id})"/>`;
  const defs = bfBlurF("if" + id, 4) + bfBlurF("ih" + id, R * .5 + 1.6) + bfBlurF("ic" + id, .9);
  return bfEye(c, g, bfIrisCol(r, true), { defs, sclera, top });
}
function bfEphel(c){
  const g = BF_G.iri, r = bfRng(c.seed * 67 + 5);
  const iris = c.dots.map(([x, y, rr])=>`<ellipse cx="${bfF(x)}" cy="${bfF(y)}" rx="${bfF(rr)}" ry="${bfF(rr * (.75 + r() * .25))}" fill="#3d2211" opacity=".92" transform="rotate(${Math.round(r() * 180)} ${bfF(x)} ${bfF(y)})"/>`).join("");
  return bfEye(c, g, bfIrisCol(r, false), { iris });
}

/* Typen: Name, Lage, Synonyme (Freitext), ähnliche Befunde (Auswahl), Merkmale, Vorgehen, Doku-Felder, Lösungspunkte */
const BF_RE = {
  lage: /\b(1[0-2]|[1-9]) ?(uhr|h)\b|nasal|temporal|oben|unten|superior|inferior|lidspalte/,
  mm: /\d ?(mm|millimeter)\b/,
  arzt: /arzt|aerzt|ophthalm|ueberweis|klinik/,
};
const bfLageTxt = c=>`Lage: ${c.hour} Uhr (${bfSide(c)})`;
/* Lage im Freitext: Uhrzeit ±1 Stunde oder die richtige Seite (nasal/temporal, sonst oben/unten) */
function bfLageRe(c){
  const h = [c.hour - 1, c.hour, c.hour + 1].map(x=>(x + 11) % 12 + 1), side = bfSide(c).split(" ").filter(Boolean), key = side.find(w=>w === "nasal" || w === "temporal") || side[0];
  return new RegExp(`\\b(${h.join("|")}) ?(uhr|h)\\b|\\b${key}`);
}
const BF_T = {
  naevus_iris: { name: "Irisnävus", loc: "iri", pig: 1, sus: false, syn: ["naevus", "nevus", "naevi", "irisnaevus", "pigmentnaevus", "muttermal", "leberfleck"], sim: ["melanom_iris", "ephelis", "narbe"],
    merk: "Flacher, scharf begrenzter brauner Fleck auf der Iris, meist unter 3 mm, ohne eigene Gefäße. Die Irisstruktur ringsum ist normal.",
    kp: c=>[[`Lage: Iris, ${c.hour} Uhr (${bfSide(c)})`, bfLageRe(c)], [`Größe ca. ${bfDe(bfR1(c.size))} mm`, bfMmM(c.size)], ["Merkmale, z. B. flach, scharf begrenzt, Farbe", /flach|scharf|begrenz|braun|rund|oval|einheitlich|pigment/], ["Keine Warnzeichen; Foto und Kontrolle", bfVorgM(c, /keine warnzeichen|ohne warnzeichen|unauffaellig|harmlos|gutartig|kein verdacht/)]] },
  melanom_iris: { name: "Irismelanom-Verdacht", loc: "iri", pig: 1, sus: true, syn: ["melanom", "melanoma", "maligne", "boesartig", "tumor"], sim: ["naevus_iris", "ephelis", "narbe"],
    merk: "Pigmentherd mit Warnzeichen: eigene Gefäße im Herd, größer als 3 mm, erhaben, Pupillenverziehung, Ectropion uveae, Pigmentaussaat, unscharfer Rand, ungleichmäßige Farbe.",
    kp: c=>[[`Lage: Iris, ${c.hour} Uhr (${bfSide(c)})`, bfLageRe(c)], [`Größe ca. ${bfDe(bfR1(c.size))} mm`, bfMmM(c.size)], [`Warnzeichen: ${c.w.map(k=>BF_WARN.iri[k]).join(", ")}`, /gefaess|erhaben|pupill|ectropion|ektropium|aussaat|unscharf|ausgefranst|ungleich|knotig|prominent|gross/], ["Vorgehen: zeitnah zum Augenarzt, Foto und Befund mitgeben", bfVorgM(c, BF_RE.arzt)]] },
  naevus_bh: { name: "Bindehautnävus", loc: "bin", pig: 1, sus: false, syn: ["naevus", "nevus", "naevi", "bindehautnaevus", "konjunktivalnaevus", "pigmentnaevus", "muttermal", "leberfleck"], sim: ["melanom_bh", "zyste", "pinguecula"],
    merk: "Flacher, scharf begrenzter Pigmentfleck, meist limbusnah in der Lidspalte, oft mit klaren Zysten. Verschieblich, oft seit der Jugend. Normale Gefäße ziehen vorbei.",
    kp: c=>[[`Lage: ${c.hour} Uhr (${bfSide(c)}), ${c.abst ? "limbusfern" : "limbusnah"}`, bfLageRe(c)], [`Größe ca. ${bfDe(bfR1(c.size))} mm`, bfMmM(c.size)], ["Merkmale, z. B. flach, scharf begrenzt, Farbe, Zysten", /flach|scharf|begrenz|braun|zyste|verschieb|pigment|rund|oval/], ["Keine Warnzeichen; Foto und Kontrolle", bfVorgM(c, /keine warnzeichen|ohne warnzeichen|unauffaellig|harmlos|gutartig|kein verdacht/)]] },
  melanom_bh: { name: "Bindehautmelanom-Verdacht", loc: "bin", pig: 1, sus: true, syn: ["melanom", "melanoma", "maligne", "boesartig", "tumor"], sim: ["naevus_bh", "hyposphagma", "pterygium"],
    merk: "Pigmentherd mit erweiterten, geschlängelten Ernährungsgefäßen, die im Herd enden. Dazu oft knotig erhaben, unregelmäßig, ungleichmäßige Farbe.",
    kp: c=>[[`Lage: ${c.hour} Uhr (${bfSide(c)}), ${c.abst ? "limbusfern" : "limbusnah"}`, bfLageRe(c)], [`Größe ca. ${bfDe(bfR1(c.size))} mm`, bfMmM(c.size)], [`Warnzeichen: ${c.w.map(k=>BF_WARN.bin[k]).join(", ")}`, /gefaess|erhaben|knotig|unregelmaess|unscharf|ungleich|ernaehr|prominent/], ["Vorgehen: zeitnah zum Augenarzt, Foto und Befund mitgeben", bfVorgM(c, BF_RE.arzt)]] },
  zyste: { atlasZoom: true, name: "Bindehautzyste", loc: "bin", syn: ["zyste", "zysten", "cyste", "bindehautzyste", "konjunktivalzyste", "retentionszyste", "einschlusszyste"], sim: ["pinguecula", "naevus_bh", "pterygium"], f: ["lage", "abst", "gr"],
    merk: "Klare, mit Flüssigkeit gefüllte Blase der Bindehaut: rund, glasig durchscheinend, prall erhaben, scharf begrenzt, verschieblich. Gefäße ziehen darüber oder daran vorbei.",
    vorgT: ()=>"Harmlos. Foto und Doku. Bei Beschwerden, Wachstum oder Problemen mit Kontaktlinsen zum Augenarzt; er kann sie entfernen.",
    make(c, r, pick, g){ c.gr = r() < .35 ? 0 : r() < .8 ? 1 : 2; c.size = [2.2 + r() * .7, 3.3 + r() * 1.5, 5.4 + r() * .9][c.gr]; c.form = r() < .6 ? 0 : 1;
      c.shape = Array.from({ length: 5 }, (_, j)=>[(r() - .5) * .05 / (1 + j * .35), r() * 6.28]); c.abst = r() < .6 ? 0 : 1; c.hour = pick(c.gr === 0 && c.abst === 0 ? [2, 3, 4, 8, 9, 10] : [3, 9]); bfPlaceBin(c, r, g);
      c.vorg = 0; c.age = bfInt(r, 22, 70); c.anam = `${c.who}, ${c.age} Jahre: beim Sehtest aufgefallen, keine Beschwerden.`; },
    draw: bfZyste,
    doc: c=>`${c.eye}: Bindehaut bulbär, ${c.hour} Uhr (${bfSide(c)}), ${c.abst ? `limbusfern (ca. ${bfDe(c.limb)} mm)` : "limbusnah"}; ca. ${bfDe(bfR1(c.size))} mm; ${c.form ? "oval" : "rund"}, klar durchscheinend, prall erhaben, scharf begrenzt.`,
    kp: c=>[[`Lage: ${c.hour} Uhr (${bfSide(c)}), ${c.abst ? "limbusfern" : "limbusnah"}`, bfLageRe(c)], [`Größe ca. ${bfDe(bfR1(c.size))} mm`, bfMmM(c.size)], ["Merkmale: klar, durchscheinend, erhaben, scharf begrenzt", /klar|durchschein|glasig|transparent|blaeschen|blase|fluessig|prall/], ["Vorgehen: harmlos, Foto; bei Beschwerden zum Augenarzt", bfVorgM(c, /harmlos|unbedenklich/)]] },
  pinguecula: { name: "Pinguecula", loc: "bin", syn: ["pinguecula", "pinguekula", "pingueculum", "lidspaltenfleck"], sim: ["pterygium", "zyste", "naevus_bh"], f: ["lage", "hhb"],
    merk: "Gelblich-weißliche, leicht erhabene Verdickung der Bindehaut in der Lidspalte, meist nasal, oft an beiden Augen. Endet vor dem Limbus und wächst nicht auf die Hornhaut. Ursache: UV-Licht, Wind, Staub.",
    vorgT: ()=>"Harmlos. UV-Schutz empfehlen. Bei Reizung (Rötung, Fremdkörpergefühl) Tränenersatz bzw. Augenarzt. Bei Kontaktlinsen: Der Linsenrand darf nicht auf der Pinguecula reiben.",
    make(c, r, pick, g){ c.hour = r() < .75 ? bfNas(c) : bfTmp(c); c.size = 2.6 + r() * 1.9; c.wid = c.size * (.55 + r() * .2); c.gap = .3 + r() * .5; c.hhb = 0;
      [c.x, c.y] = bfPol(g, bfAng(c.hour), g.R + (c.gap + c.size / 2) * c.mm); c.vorg = 0; c.age = bfInt(r, 42, 76); c.anam = `${c.who}, ${c.age} Jahre, ist beruflich viel im Freien. Keine Beschwerden.`; },
    draw: bfPingu,
    doc: c=>`${c.eye}: Bindehaut in der Lidspalte, ${c.hour} Uhr (${bfSide(c)}), limbusnah, endet vor dem Limbus; ca. ${bfDe(bfR1(c.size))} mm lang; gelblich-weiß, leicht erhaben, Hornhaut frei.`,
    kp: c=>[[bfLageTxt(c) + ", in der Lidspalte", bfLageRe(c)], ["Merkmale: gelblich-weiß, leicht erhaben", /gelb|weiss|erhaben|verdick|fett/], ["Endet vor dem Limbus, nicht auf der Hornhaut", (n, raw)=>bfParseF(c, BF_FD.hhb, raw).ok], ["Vorgehen: harmlos, UV-Schutz; bei Reizung Tränenersatz oder Augenarzt", bfVorgM(c, /sonnenbrille|traenenersatz|harmlos/)]] },
  pterygium: { name: "Pterygium", loc: "bin", syn: ["pterygium", "pterigium", "pterygion", "fluegelfell", "flugelfell"], sim: ["pinguecula", "neovask", "zyste"], f: ["lage", "hhb", "aus"],
    merk: "Dreieckige, gefäßreiche Bindehautfalte, die meist von nasal über den Limbus auf die Hornhaut wächst. Kopf grauweiß auf der Hornhaut, davor manchmal eine bräunliche Linie. Ursache u. a. UV-Licht.",
    vorgT: ()=>"Zum Augenarzt zur Abklärung und Kontrolle. Wächst es Richtung Pupille, kann es das Sehen stören und einen Astigmatismus machen; dann wird es operiert. UV-Schutz empfehlen.",
    make(c, r, pick, g){ c.hour = r() < .85 ? bfNas(c) : bfTmp(c); c.aus = r() < .35 ? 0 : r() < .75 ? 1 : 2; c.ext = [1.2 + r() * .6, 2.3 + r() * 1.4, 4.3 + r() * .8][c.aus];
      c.hb = 2.8 + r() * 1; c.hn = 1 + r() * .4; c.stocker = r() < .5; c.hhb = 1; c.size = c.ext + 4; const a = bfAng(c.hour); [c.x, c.y] = bfPol(g, a, g.R);
      const [zx, zy] = bfPol(g, a, g.R + (1.6 - c.ext / 2) * c.mm); c.zoom = { x: zx, y: zy, w: Math.max(150, (c.ext + 7) * c.mm) };
      c.vorg = 1; c.age = bfInt(r, 48, 76); c.anam = `${c.who}, ${c.age} Jahre, hat jahrelang im Freien gearbeitet. Bemerkt seit Längerem ein „Häutchen“ am Auge.`; },
    draw: bfPteryg,
    doc: c=>`${c.eye}: dreieckige, gefäßreiche Bindehautfalte von ${bfSide(c)} (${c.hour} Uhr), reicht ca. ${bfDe(bfR1(c.ext))} mm über den Limbus auf die Hornhaut; Kopf grauweiß${c.stocker ? ", davor bräunliche Linie" : ""}.`,
    kp: c=>[[bfLageTxt(c), bfLageRe(c)], ["Merkmale: dreieckige, gefäßreiche Bindehautfalte", /dreieck|gefaess|falte|fleischig|keil/], [`Wächst über den Limbus auf die Hornhaut (ca. ${bfDe(bfR1(c.ext))} mm)`, (n, raw)=>bfParseF(c, BF_FD.hhb, raw).ok || bfMmClose(raw, c.ext)], ["Vorgehen: zum Augenarzt (Kontrolle, ggf. OP), UV-Schutz", bfVorgM(c, BF_RE.arzt)]] },
  hyposphagma: { name: "Hyposphagma", loc: "bin", syn: ["hyposphagma", "hyposphagmen", "unterblutung", "bindehautunterblutung", "einblutung", "bindehautblutung", "subkonjunktivaleblutung", "blutunterlaufen", "blutungunterderbindehaut"], sim: ["melanom_bh", "infiltrat", "pterygium"], f: ["lage"],
    merk: "Flächige, hellrote Blutung unter der Bindehaut, scharf begrenzt, flach, endet am Limbus. Meist ohne Schmerzen und ohne Sehverschlechterung, z. B. nach Pressen, Husten, Reiben, bei Bluthochdruck oder Blutverdünnern.",
    vorgT: ()=>"Kunden beruhigen; es heilt meist in 1–3 Wochen von selbst (Farbe wird gelblich). Zum Arzt bei Unfall, Schmerzen, Sehverschlechterung oder wenn es öfter vorkommt (Blutdruck, Gerinnung prüfen lassen).",
    make(c, r, pick, g){ c.hour = pick([3, 3, 9, 9, 2, 4, 8, 10]); c.size = 6.5 + r() * 4; c.form = 1; c.shape = Array.from({ length: 5 }, (_, j)=>[(r() - .5) * (j < 2 ? .22 : .06), r() * 6.28]);
      [c.x, c.y] = bfPol(g, bfAng(c.hour), g.R + c.size * c.mm * .2); c.rot = bfAng(c.hour) + Math.PI / 2; c.zoom = { x: c.x, y: c.y, w: Math.min(360, Math.max(150, c.size * c.mm * 1.8)) };
      c.vorg = 0; c.age = bfInt(r, 50, 82); c.anam = `${c.who}, ${c.age} Jahre, hat es heute Morgen im Spiegel bemerkt. Keine Schmerzen, kein Unfall, Sehen unverändert.`; },
    draw: bfHypo,
    doc: c=>`${c.eye}: flächige, hellrote Blutung unter der Bindehaut, um ${c.hour} Uhr (${bfSide(c)}), ca. ${Math.round(c.size)} mm, scharf begrenzt, flach, reicht bis an den Limbus; Hornhaut klar.`,
    kp: c=>[[bfLageTxt(c), bfLageRe(c)], ["Merkmale: flächig, hellrot, scharf begrenzt, flach", /rot|flaech|scharf|flach|blut/], ["Kein Unfall, keine Schmerzen, Sehen unverändert", /unfall|trauma|schmerz|sehen|visus|blutdruck|blutverduenn|husten|pressen/], ["Vorgehen: beruhigen, heilt von selbst; bei Unfall, Schmerz oder Wiederholung zum Arzt", bfVorgM(c, /harmlos|selbst|beruhig|allein|blutdruck/)]] },
  arcus: { name: "Arcus senilis (Arcus lipoides)", loc: "hh", syn: ["arcus", "arkus", "arcussenilis", "arcuslipoides", "arcusjuvenilis", "greisenbogen", "altersring", "altersbogen", "lipoidbogen", "fettring"], sim: ["narbe", "infiltrat", "neovask"], f: ["ring"],
    merk: "Grauweißer Bogen oder Ring in der Hornhautperipherie durch Fetteinlagerung. Typisch: ein klarer Streifen zwischen Bogen und Limbus. Beginnt meist oben und unten, schließt sich später zum Ring. Beidseits, das Sehen ist nicht gestört.",
    vorgT: c=>c && c.young ? `Bei ${c.age} Jahren (unter etwa 50): ärztlich abklären lassen, z. B. Blutfettwerte beim Hausarzt. Das gilt auch, wenn er nur an einem Auge auftritt.` : "Im höheren Alter harmlos: dokumentieren. Bei jüngeren Menschen (unter etwa 50) oder nur an einem Auge: ärztlich abklären lassen, z. B. Blutfettwerte beim Hausarzt.",
    make(c, r, pick, g){ c.young = r() < .35; c.age = c.young ? bfInt(r, 34, 47) : bfInt(r, 60, 84); c.ring = r() < .5 ? 0 : 1; c.bw = 1 + r() * .7; c.gap = .3 + r() * .3; c.span = .75 + r() * .35;
      c.hour = 12; [c.x, c.y] = bfPol(g, -Math.PI / 2, g.R - (c.gap + c.bw / 2) * c.mm); c.size = 3; c.zoom = { x: c.x, y: c.y + 12, w: 150 };
      c.vorg = c.young ? 1 : 0; c.anam = `${c.who}, ${c.age} Jahre. Keine Beschwerden, am anderen Auge sieht es genauso aus.`; },
    draw: bfArcus,
    doc: c=>`${c.eye}: grauweißer ${c.ring ? "geschlossener Ring" : "Bogen oben und unten"} in der Hornhautperipherie, ca. ${bfDe(bfR1(c.bw))} mm breit, klarer Streifen zum Limbus; Hornhaut sonst klar. Beidseits, ${c.age} Jahre.`,
    kp: c=>[["Merkmale: grauweißer Bogen bzw. Ring in der Hornhautperipherie", /ring|bogen|grau|weiss|peripher|rand/], ["Klarer Streifen zwischen Bogen und Limbus", /klar|luzid|intervall|streifen|abstand|frei/], [c.ring ? "Ausprägung: geschlossener Ring" : "Ausprägung: Bögen oben und unten", c.ring ? /geschlossen|ring|zirkulaer|rundum|ganz/ : /oben|unten|bogen|boegen/], c.young ? [`Vorgehen: mit ${c.age} Jahren ärztlich abklären (Blutfettwerte)`, bfVorgM(c, /blutfett|cholesterin|lipid|fettstoff/)] : ["Vorgehen: im Alter harmlos, dokumentieren", bfVorgM(c, /harmlos|alter|unbedenklich|normal/)]] },
  neovask: { atlasZoom: true, name: "Hornhaut-Neovaskularisation", loc: "hh", syn: ["neovaskularisation", "neovaskularisierung", "vaskularisation", "gefaesseinsprossung", "einsprossung", "gefaesseinwachsung", "eingewachsenegefaesse", "pannus", "mikropannus"], sim: ["pterygium", "arcus", "infiltrat"], f: ["lage", "tief"],
    merk: "Gefäße wachsen vom Limbus in die sonst gefäßfreie, klare Hornhaut, deutlich über den normalen Gefäßsaum am Limbus hinaus. Bei Kontaktlinsenträgern ein Zeichen für Sauerstoffmangel.",
    vorgT: ()=>"Dokumentieren (Lage, Einwachstiefe in mm, Foto, Grading). KL-Versorgung ändern: Tragezeit verkürzen, Material mit hoher Sauerstoffdurchlässigkeit (Silikonhydrogel oder formstabil). Augenarzt einbeziehen.",
    make(c, r, pick, g){ c.hour = pick([2, 3, 4, 8, 9, 10, 5, 7]); c.tief = r() < .5 ? 1 : 2; c.depth = c.tief === 1 ? 1.2 + r() * .6 : 2.3 + r() * 1.2; c.span = .4 + r() * .3;
      const a = bfAng(c.hour); [c.x, c.y] = bfPol(g, a, g.R - c.depth * c.mm / 2); c.size = c.depth + 2; const [zx, zy] = bfPol(g, a, g.R - c.depth * c.mm * .35); c.zoom = { x: zx, y: zy, w: Math.max(150, (c.depth + 6) * c.mm) };
      c.vorg = 1; c.age = bfInt(r, 26, 52); c.anam = `${c.who}, ${c.age} Jahre, trägt seit vielen Jahren weiche Monatslinsen, oft 14 Stunden am Tag.`; },
    draw: bfNeo,
    doc: c=>`${c.eye}: Gefäße wachsen um ${c.hour} Uhr (${bfSide(c)}) ca. ${bfDe(bfR1(c.depth))} mm vom Limbus in die Hornhaut ein; Limbus dort gerötet.`,
    kp: c=>[[bfLageTxt(c), bfLageRe(c)], [`Einwachstiefe ca. ${bfDe(bfR1(c.depth))} mm ab Limbus`, bfMmM(c.depth)], ["Ursache: Sauerstoffmangel durch die Kontaktlinse (Tragezeit, Material)", /sauerstoff|o2|hypox|tragezeit|kontaktlinse|linse|dk/], ["Vorgehen: KL-Versorgung ändern und Augenarzt einbeziehen", bfVorgM(c, /material|silikon|formstabil|tragezeit|pause|\bdk\b/)]] },
  narbe: { atlasZoom: true, name: "Hornhautnarbe", loc: "hh", syn: ["narbe", "hornhautnarbe", "leukom", "nubecula", "hornhauttruebung", "truebung", "vernarbung"], sim: ["infiltrat", "arcus", "naevus_iris"], f: ["lage", "grh"],
    merk: "Umschriebene, grauweiße Trübung in der Hornhaut, flach, das Auge ist reizfrei. Nach alter Verletzung oder Entzündung. Je nach Dichte: Nubecula (zart), Macula (mittel), Leukom (dicht, weiß).",
    vorgT: ()=>"Dokumentieren (Lage, Größe, Foto) und Visus prüfen. Zentral kann sie das Sehen stören und einen irregulären Astigmatismus machen; formstabile Kontaktlinsen können helfen. Neu, mit Rötung oder Schmerzen: sofort zum Augenarzt.",
    make(c, r, pick, g){ c.grh = r() < .25 ? 0 : r() < .7 ? 1 : 2; c.size = [1 + r() * .35, 1.7 + r() * 1.1, 3.3 + r() * 1][c.grh]; c.hour = bfInt(r, 1, 12); c.form = 2; c.rand = r() < .5 ? 0 : 1;
      c.shape = Array.from({ length: 5 }, (_, j)=>[(r() - .5) * .5 / (1 + j * .35), r() * 6.28]); c.rot = r() * Math.PI; [c.x, c.y] = bfPol(g, bfAng(c.hour), g.R * (.45 + r() * .28));
      c.zoom = { x: c.x, y: c.y, w: Math.max(130, c.size * c.mm * 5) }; c.vorg = 0; c.age = bfInt(r, 32, 70); c.anam = `${c.who}, ${c.age} Jahre: vor Jahren eine Verletzung mit einem Metallsplitter, seitdem ein kleiner Fleck. Auge reizfrei, keine Beschwerden.`; },
    draw: bfNarbe,
    doc: c=>`${c.eye}: umschriebene grauweiße Trübung der Hornhaut, ${c.hour} Uhr (${bfSide(c)}), mittlere Peripherie; ca. ${bfDe(bfR1(c.size))} mm, flach, ${c.rand ? "unscharf" : "scharf"} begrenzt; Auge reizfrei.`,
    kp: c=>[[bfLageTxt(c), bfLageRe(c)], [`Größe ca. ${bfDe(bfR1(c.size))} mm`, bfMmM(c.size)], ["Merkmale: grauweiß, flach, Auge reizfrei", /grau|weiss|flach|reizfrei|ruhig|alt/], ["Vorgehen: dokumentieren, Visus prüfen; bei Rötung oder Schmerz sofort zum Augenarzt", bfVorgM(c, /visus|sehschaerfe/)]] },
  infiltrat: { atlasZoom: true, name: "Hornhautinfiltrat (Keratitis-Verdacht)", loc: "hh", syn: ["infiltrat", "infiltrate", "keratitis", "hornhautentzuendung", "ulkus", "ulcus", "ulcuscorneae", "hornhautgeschwuer", "hornhautulkus"], sim: ["narbe", "arcus", "neovask"], f: ["lage"],
    merk: "Weißlicher, unscharf begrenzter Fleck in der Hornhaut mit Rötung rund um den Limbus (ziliare Injektion). Dazu oft Schmerzen, Lichtscheu, Tränen. Bei Kontaktlinsenträgern Verdacht auf eine (mikrobielle) Keratitis.",
    vorgT: ()=>"Notfall: Kontaktlinse sofort herausnehmen und nicht wieder einsetzen, noch am selben Tag zum Augenarzt. Linse und Behälter mitgeben.",
    make(c, r, pick, g){ c.size = .7 + r() * 1.1; c.hour = bfInt(r, 1, 12); c.form = 0; c.shape = Array.from({ length: 5 }, (_, j)=>[(r() - .5) * .18 / (1 + j * .35), r() * 6.28]); c.rot = r() * Math.PI;
      [c.x, c.y] = bfPol(g, bfAng(c.hour), g.R * (r() < .6 ? .7 + r() * .12 : .35 + r() * .2)); c.zoom = { x: c.x, y: c.y, w: 150 };
      c.vorg = 2; c.age = bfInt(r, 19, 35); c.anam = `${c.who}, ${c.age} Jahre, Monatslinsen, hat mit den Linsen geschlafen. Seit gestern Schmerzen, Lichtscheu und Tränen.`; },
    draw: bfInfil,
    doc: c=>`${c.eye}: weißlicher, unscharf begrenzter Fleck in der Hornhaut, ${c.hour} Uhr (${bfSide(c)}), ca. ${bfDe(bfR1(c.size))} mm; Rötung rund um den Limbus (ziliare Injektion). Schmerzen, Lichtscheu.`,
    kp: c=>[[bfLageTxt(c), bfLageRe(c)], ["Merkmale: weißlich, unscharf begrenzt, Rötung um den Limbus", /weiss|unscharf|roet|injektion|rot/], ["Beschwerden: Schmerzen, Lichtscheu, mit Linsen geschlafen", /schmerz|licht|traen|geschlafen|nacht/], ["Vorgehen: KL sofort raus, noch heute zum Augenarzt", bfVorgM(c, /sofort|notfall|heute|umgehend/)]] },
  ephelis: { atlasZoom: true, name: "Iris-Sommersprossen (Epheliden)", loc: "iri", syn: ["ephelis", "epheliden", "ephelide", "sommersprosse", "sommersprossen", "irissommersprossen", "pigmentfleck", "pigmentflecken", "pigmentpunkte", "irisfreckles"], sim: ["naevus_iris", "melanom_iris", "narbe"], f: ["anz"],
    merk: "Kleine (unter 1 mm), flache, scharf begrenzte dunkelbraune Pünktchen auf der Irisoberfläche, oft mehrere und verstreut. Die Irisstruktur bleibt unverändert, es gibt keinen Herd.",
    vorgT: ()=>"Harmlos: Foto und Doku. Unterschied zur Pigmentaussaat beim Melanom: Dort liegt feiner Pigmentstaub rund um einen Tumorherd, oft unten im Kammerwinkel.",
    make(c, r, pick, g){ c.anz = r() < .3 ? 0 : 1; const n = c.anz ? bfInt(r, 3, 8) : 1, rp = g.R * .32; c.dots = [];
      for(let i = 0, k = 0; i < n && k < 200; k++){ const t = r() * Math.PI * 2, d = rp + 8 + r() * (g.R - rp - 16), x = g.cx + Math.cos(t) * d, y = g.cy + Math.sin(t) * d; if(Math.abs(y - g.cy) > g.R * .6 || c.dots.some(q=>Math.hypot(q[0] - x, q[1] - y) < 9)) continue; c.dots.push([x, y, (.3 + r() * .45) * c.mm / 2]); i++; }
      [c.x, c.y] = c.dots[0]; c.hour = Math.round((Math.atan2(c.y - g.cy, c.x - g.cx) + Math.PI / 2) / (Math.PI * 2) * 12 + 12) % 12 || 12; c.size = 3; c.zoom = c.anz ? { x: g.cx, y: g.cy, w: 230 } : { x: c.x, y: c.y, w: 130 };
      c.vorg = 0; c.age = bfInt(r, 18, 62); c.anam = `${c.who}, ${c.age} Jahre: Zufallsbefund beim Sehtest, keine Beschwerden.`; },
    draw: bfEphel,
    doc: c=>`${c.eye}: ${c.anz ? `${c.dots.length} kleine` : "ein kleiner"}, flache${c.anz ? "" : "r"}, dunkelbraune${c.anz ? "" : "r"} ${c.anz ? "Pünktchen" : "Punkt"} auf der Iris (unter 1 mm)${c.anz ? ", verstreut" : ""}, scharf begrenzt; Irisstruktur unverändert.`,
    kp: c=>[[c.anz ? "Mehrere kleine Pünktchen (unter 1 mm), verstreut" : "Ein kleiner Punkt (unter 1 mm)", /klein|punkt|mehrere|viele|verstreut|unter 1|einzel/], ["Flach, scharf begrenzt, dunkelbraun", /flach|scharf|braun|dunkel/], ["Irisstruktur unverändert, kein Herd, keine Gefäße", /struktur|kein herd|kein tumor|keine gefaess|ohne gefaess|unveraendert|keine raumforderung/], ["Vorgehen: harmlos, Foto und Doku", bfVorgM(c, /harmlos|unbedenklich/)]] },
};
const BF_KEYS = Object.keys(BF_T);
function bfMakeX(seed, t, forced){
  const r = bfRng(seed * 7 + 3), pick = a=>a[Math.floor(r() * a.length)], T = BF_T[t];
  const c = Object.assign({ seed, t, loc: T.loc, eye: r() < .5 ? "R" : "L", sus: false, w: [], bes: [], who: r() < .5 ? "Kunde" : "Kundin" }, forced || {});
  const g = BF_G[c.loc]; c.mm = g.R * 2 / 12; T.make(c, r, pick, g); c.lage = c.hour % 12;
  return c;
}
/* ein Trainingsfall: Typ würfeln (oder vorgeben), Befund erzeugen, Auswahl-Namen mischen */
function bfCase(seed, forced){
  forced = forced || {}; const r = bfRng(seed * 3 + 1), t = forced.t || BF_KEYS[Math.floor(r() * BF_KEYS.length)], T = BF_T[t];
  let c;
  if(T.pig){ const f = { loc: T.loc, sus: T.sus }; if(forced.w) f.w = forced.w; if(forced.eye) f.eye = forced.eye; c = bfMake(seed, f); c.vorg = c.eins; c.anam = ""; }
  else { const f = Object.assign({}, forced); delete f.t; c = bfMakeX(seed, t, f); }
  c.t = t;
  const o = [t, ...T.sim]; for(let i = o.length - 1; i > 0; i--){ const j = Math.floor(r() * (i + 1)); [o[i], o[j]] = [o[j], o[i]]; } c.bopt = o;
  return c;
}
const bfName = c=>BF_T[c.t].name;
const bfDocAny = c=>BF_T[c.t].pig ? bfDoc(c) : BF_T[c.t].doc(c);
const bfVorgAny = c=>BF_T[c.t].pig ? bfAdvice(c) : BF_T[c.t].vorgT(c);
/* Freitext: Befundnamen finden (Synonyme, kleine Tippfehler ok) */
function bfNorm(s){ return String(s).toLowerCase().replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss").replace(/[^a-z0-9]+/g, " ").trim(); }
function bfFind(text){
  const words = bfNorm(text).split(" ").filter(Boolean), joined = words.join(""), found = new Set();
  BF_KEYS.forEach(k=>{ for(const s of BF_T[k].syn){ const y = bfNorm(s).replace(/ /g, ""), tol = y.length >= 9 ? 2 : y.length >= 6 ? 1 : 0;
    if(y.length >= 6 && joined.includes(y)){ found.add(k); return; }
    for(let i = 0; i < words.length; i++) for(let n = 1; n <= 4 && i + n <= words.length; n++){ const x = words.slice(i, i + n).join(""); if(Math.abs(x.length - y.length) <= tol && lev(x, y) <= tol){ found.add(k); return; } } } });
  /* Nävus/Melanom: steht nur ein Ort im Text, gilt nur der Befund an diesem Ort */
  const iri = /iris/.test(joined), bh = /bindehaut|konjunktiv|sklera|lidspalte/.test(joined);
  if(iri !== bh) [["naevus_iris", "naevus_bh"], ["melanom_iris", "melanom_bh"]].forEach(([i, b])=>{ if(found.has(i) && found.has(b)) found.delete(iri ? b : i); });
  return found;
}
/* Lösungspunkte für den Freitext: Punkt 1 ist immer der Befund */
function bfKp(c){ return [[`Befund: ${bfName(c)}`, null]].concat(BF_T[c.t].kp(c)); }

/* ------------------ Befunde: Startseite, Bildatlas, drei Trainingsstufen ------------------ */
const BF_FD = {
  abst: { k: "abst", t: "Abstand zum Limbus", o: ["limbusnah (bis 1 mm)", "limbusfern (über 2 mm)"] },
  gr: { k: "gr", t: "Größe (größter Durchmesser, Maßstab im Bild)", o: ["unter 3 mm", "3–5 mm", "über 5 mm"] },
  hhb: { k: "hhb", t: "Reicht der Befund auf die Hornhaut?", o: ["nein, endet vor dem Limbus", "ja, über den Limbus"] },
  aus: { k: "aus", t: "Ausdehnung auf der Hornhaut (ab Limbus)", o: ["unter 2 mm", "2–4 mm", "über 4 mm"] },
  ring: { k: "ring", t: "Ausprägung", o: ["Bögen oben und unten", "geschlossener Ring"] },
  tief: { k: "tief", t: "Einwachstiefe ab Limbus", o: ["bis 1 mm", "1–2 mm", "über 2 mm"] },
  grh: { k: "grh", t: "Größe (Maßstab im Bild)", o: ["unter 1,5 mm", "1,5–3 mm", "über 3 mm"] },
  anz: { k: "anz", t: "Anzahl", o: ["ein einzelner Fleck", "mehrere kleine Flecken"] },
  vorg: { k: "vorg", t: "Vorgehen", o: BF_VORG },
};
const BF_LV = { 1: "Stufe 1 · Erkennen", 2: "Stufe 2 · Dokumentieren", 3: "Stufe 3 · Freitext" };
let bfLevel = 1;
/* Felder je Stufe: 1 = nur Befund, 2 = Befund + Doku + Vorgehen */
function bfFields(c, level){
  const T = BF_T[c.t], F = [{ k: "befund", t: "Befund", o: c.bopt.map(k=>BF_T[k].name) }];
  if(level === 1) return F;
  if(T.pig) F.push(...bfPigF(c.loc)); else T.f.forEach(k=>F.push(k === "lage" ? bfPigF("iri")[0] : BF_FD[k]));
  F.push(BF_FD.vorg);
  return F;
}
function bfTruth(c, f){
  if(f.k === "befund") return c.bopt.indexOf(c.t);
  if(f.multi){ const last = f.o.length - 1; return c.bes.length ? c.bes.slice().sort() : [last]; }
  return f.k === "lage" ? c.hour % 12 : c[f.k];
}
/* Bildatlas: feste Beispiele je Befundart */
const BF_ATLAS = [["naevus_iris", 21, { eye: "R", w: [] }], ["melanom_iris", 22, { eye: "R", w: ["gef", "gr", "hoehe", "pup", "ect"] }], ["ephelis", 1, { eye: "R" }],
  ["naevus_bh", 31, { eye: "R", w: [] }], ["melanom_bh", 32, { eye: "R", w: ["feed", "hoehe", "farbe"] }], ["zyste", 7, { eye: "R" }],
  ["pinguecula", 3, { eye: "R" }], ["pterygium", 4, { eye: "R" }], ["hyposphagma", 6, { eye: "R" }],
  ["arcus", 8, { eye: "R" }], ["neovask", 9, { eye: "R" }], ["narbe", 10, { eye: "R" }], ["infiltrat", 11, { eye: "R" }]];
function bfAtlasCase(t, seed, f){ return bfCase(seed, Object.assign({ t }, f)); }
function bfHome(){
  currentView = "befunde"; setTab("lernen");
  const pig = (t, seed, w)=>bfAtlasCase(t, seed, { eye: "R", w });
  const blood = [["iri", pig("naevus_iris", 21, []), pig("melanom_iris", 22, ["gef", "gr", "hoehe", "pup", "ect"])], ["bin", pig("naevus_bh", 31, []), pig("melanom_bh", 32, ["feed", "hoehe", "farbe"])]];
  const lv = [[1, "Befund erkennen", "Bild ansehen und aus vier Befunden wählen", "leicht"], [2, "Befund dokumentieren", "Befund, Lage, Größe, Merkmale und Vorgehen auswählen", "mittel"], [3, "Freitext wie in der Praxis", "Nur ein Textfeld: benennen, beschreiben, Vorgehen. Die App wertet automatisch aus", "schwer"]];
  app.innerHTML = `<div class="top"><button class="link" id="back">‹ Zurück</button></div>
    <div class="qtitle">Vorderer Augenabschnitt · Befunde</div><h1>Befunde erkennen und dokumentieren</h1>
    <p class="lead">${BF_KEYS.length} typische Befunde an Bindehaut, Hornhaut und Iris: Nävus oder Melanom-Verdacht, Zyste, Pinguecula, Pterygium, Hyposphagma, Arcus senilis, Gefäßeinsprossung, Narbe, Infiltrat und Iris-Sommersprossen. Die Bilder sind gezeichnet und zeigen die typischen Merkmale. Du beschreibst und dokumentierst, die Diagnose stellt der Augenarzt.</p>
    <h2>Training</h2>
    ${lv.map(([n, a, b, c])=>`<button class="item tentry bflv" data-lv="${n}"><span class="t"><span class="name">Stufe ${n}: ${esc(a)}</span><span class="meta">${esc(b)}</span></span><span class="badge b-open">${esc(c)}</span></button>`).join("")}
    <label class="kp bfsw"><input type="checkbox" id="bffreeh"${bfFree ? " checked" : ""}><span><b>Freifeld in Stufe 1 und 2:</b> Antworten selbst eintippen statt anklicken. Die App wertet automatisch aus.</span></label>
    <div class="tipbox"><b>Doku-Schema</b><ol style="margin:6px 0 0;padding-left:20px">
      <li>Auge: R oder L</li><li>Befund benennen (vorsichtig: „Verdacht auf …“)</li><li>Ort und Lage: Bindehaut, Hornhaut oder Iris, Uhrzeit, bei der Bindehaut auch Abstand zum Limbus</li>
      <li>Größe in mm (bei der Hornhaut auch Einwachstiefe ab Limbus)</li><li>Merkmale: Form, Begrenzung, Farbe, Erhabenheit, Gefäße</li>
      <li>Anamnese: Beschwerden, Kontaktlinsen, seit wann</li><li>Vorgehen, Foto mit Datum</li></ol></div>
    <section class="bfsec"><h2>Bildatlas</h2><p class="small">Je ein Beispiel mit den typischen Merkmalen und dem Vorgehen.</p>
      <div class="bfpair">${BF_ATLAS.map(([t, seed, f])=>{ const c = bfAtlasCase(t, seed, f), T = BF_T[t];
        return `<figure>${bfDraw(c, !!T.atlasZoom)}<figcaption><b>${esc(T.name)}</b><br>${esc(T.merk)}<br><b>Vorgehen:</b> ${esc(bfVorgAny(c))}<br><span class="bfdoc"><b>Doku:</b> ${esc(bfDocAny(c))}</span></figcaption></figure>`; }).join("")}</div></section>
    <section class="bfsec"><h2>Nävus oder Melanom: wichtigstes Warnzeichen ist die Blutversorgung</h2>
      <p class="small">Lupen-Ausschnitte: links ein Nävus, rechts ein Melanom-Verdacht.</p>
      ${blood.map(([loc, a, b])=>`<h3 class="bfh3">${esc(BF_LOC[loc])}</h3><div class="bfpair">
        <figure>${bfDraw(a, true)}<figcaption><b>Nävus</b><br>${loc === "iri" ? "Keine eigenen Gefäße, die Irisstruktur ringsum ist normal." : "Normale, feine Bindehautgefäße ziehen am Herd vorbei und enden nicht in ihm."}</figcaption></figure>
        <figure>${bfDraw(b, true)}<figcaption><b>Melanom-Verdacht</b><br>${loc === "iri" ? "Eigene, geschlängelte Gefäße laufen über den erhabenen Herd." : "Mehrere erweiterte, geschlängelte Ernährungsgefäße ziehen zum Herd und verzweigen sich darauf."}</figcaption></figure></div>`).join("")}
      <ul class="small"><li>Iris: Lage unten (ca. 4 bis 9 Uhr) erhöht das Risiko; Blut in der Vorderkammer ist ein Warnzeichen.</li><li>Bindehaut: ungewöhnliche Lage (Fornix, Lidinnenseite, Karunkel), Wachstum und neue flächige Pigmentierung im Erwachsenenalter sind Warnzeichen.</li></ul>
      <div class="tipbox"><b>Gefäße gut sehen und dokumentieren</b><ul style="margin:6px 0 0;padding-left:20px">
        <li>Grünfilter (rotfrei): Gefäße erscheinen dunkel und kontrastreich</li><li>Mittlere bis hohe Vergrößerung, diffus und fokal beleuchten</li>
        <li>Notieren: Anzahl, Verlauf (woher, wohin), Kaliber im Vergleich zu den Nachbargefäßen, endet im Herd ja oder nein</li><li>Foto mit und ohne Grünfilter</li></ul></div></section>`;
  $("#back").onclick = ()=>(bfBack || (()=>fachView("Biomedizin")))();
  $("#bffreeh").onchange = e=>bfSetFree(e.target.checked);
  app.querySelectorAll(".bflv").forEach(b=>b.onclick = ()=>{ bfLevel = +b.dataset.lv; bfStat = { n: 0, ok: 0 }; bfLast = null; bfTrain(); });
  window.scrollTo(0,0);
}
let bfLast = null;
/* neuer Fall, möglichst nicht derselbe Befund wie zuletzt */
function bfNew(seed){
  if(seed) return bfCase(seed);
  for(let k = 0; k < 6; k++){ const c = bfCase(Math.floor(Math.random() * 1e9)); if(c.t !== bfLast) return c; }
  return bfCase(Math.floor(Math.random() * 1e9));
}
/* Freifeld: in Stufe 1 und 2 selbst eintippen statt anklicken */
let bfFree = (()=>{ try{ return localStorage.getItem("ml-bffree") === "1"; }catch(e){ return false; } })();
function bfSetFree(v){ bfFree = !!v; try{ localStorage.setItem("ml-bffree", bfFree ? "1" : "0"); }catch(e){} }
const bfCountTxt = ()=>bfStat.n ? `${bfStat.ok} von ${bfStat.n} Befunden ${bfLevel === 1 ? "richtig" : "fehlerfrei"}` : "Training";
function bfHead(c){
  return `<div class="top"><button class="link" id="back">‹ Befunde</button><span class="count">${bfCountTxt()}</span></div>
    <div class="qtitle">${BF_LV[bfLevel]}${bfLevel < 3 && bfFree ? " · Freifeld" : ""} · ${c.eye === "R" ? "Rechtes" : "Linkes"} Auge</div>`;
}
const bfAnam = c=>c.anam ? `<p class="bfanam"><b>Anamnese:</b> ${esc(c.anam)}</p>` : "";
/* Statistik: ein Fall zählt einmal; Korrekturen ändern nur, ob er als richtig zählt */
function bfStatSet(c, ok){
  if(c.okAll == null){ if(ok) bfStat.ok++; } else if(c.okAll !== ok) bfStat.ok += ok ? 1 : -1;
  c.okAll = ok; const el = app.querySelector(".top .count"); if(el) el.textContent = bfCountTxt();
}
function bfTrain(seed){
  currentView = "bftrain"; setTab("lernen");
  const c = bfCur = bfNew(seed); bfLast = c.t; c.pick = {}; c.okAll = null;
  const img = `<div class="bfbig">${bfDraw(c)}</div><details class="bfzoom"><summary>Lupe: Ausschnitt vergrößern</summary>${bfDraw(c, true)}</details>`;
  if(bfLevel === 3){
    app.innerHTML = `${bfHead(c)}<p class="q">Was siehst du? Benenne den Befund, beschreibe ihn und sag, was du tust.</p>${bfAnam(c)}${img}
      <textarea id="bftxt" class="otxt" placeholder="z. B. Befund, Lage (Uhrzeit), Größe in mm, Merkmale, Vorgehen" aria-label="Deine Befundbeschreibung"></textarea>
      <p class="hint">Stichworte reichen. Die App wertet deinen Text automatisch aus.</p>
      <div id="bfkp"></div><button class="primary" id="bfcheck">Auswerten</button><div id="bffb"></div>`;
    $("#back").onclick = bfHome; $("#bfcheck").onclick = bfReveal; window.scrollTo(0,0); return;
  }
  const F = bfFields(c, bfLevel), q = bfLevel === 1 ? "Welcher Befund ist das?" : "Dokumentiere den Befund.";
  const sw = `<button class="link bffree" id="bffree">${bfFree ? "Antworten zum Anklicken" : "Freifeld: selbst eintippen"}</button>`;
  if(bfFree){
    app.innerHTML = `${bfHead(c)}<p class="q">${q} ${sw}</p>${bfAnam(c)}${img}
      <div id="bfform">${F.map((f, j)=>`<div class="bfg" data-f="${f.k}"><label class="bft" for="bfi-${f.k}">${esc(f.t)}</label><input id="bfi-${f.k}" class="bfin" data-j="${j}" type="text" autocomplete="off" autocapitalize="off" spellcheck="false" enterkeyhint="${j === F.length - 1 ? "done" : "next"}" placeholder="${esc(BF_PH[f.k] || "eintippen")}"></div>`).join("")}</div>
      <button class="primary" id="bfcheck">Auswerten</button><div id="bffb"></div>`;
    const ins = [...app.querySelectorAll(".bfin")];
    ins.forEach((inp, j)=>inp.onkeydown = e=>{ if(e.key !== "Enter") return; e.preventDefault(); if(j < ins.length - 1) ins[j + 1].focus(); else bfCheckFree(); });
    $("#bfcheck").onclick = bfCheckFree;
  } else {
    app.innerHTML = `${bfHead(c)}<p class="q">${q} ${sw}</p>${bfAnam(c)}${img}
      <div id="bfform">${F.map(f=>`<div class="bfg" data-f="${f.k}"><div class="bft">${esc(f.t)}</div><div class="bfc${f.clock ? " clock" : ""}${f.k === "befund" ? " names" : ""}">${f.o.map((o, i)=>`<button data-v="${f.clock ? (i === 0 ? 12 : i) % 12 : i}">${esc(o)}</button>`).join("")}</div></div>`).join("")}</div>
      <button class="primary" id="bfcheck">Prüfen</button><div id="bffb"></div>`;
    app.querySelectorAll(".bfg").forEach(gr=>{ const f = F.find(x=>x.k === gr.dataset.f);
      gr.querySelectorAll("button").forEach(b=>b.onclick = ()=>{ if(gr.classList.contains("done")) return; const v = +b.dataset.v;
        if(f.multi){ const last = f.o.length - 1; let s = new Set(c.pick[f.k] || []); if(v === last) s = new Set([last]); else { s.delete(last); s.has(v) ? s.delete(v) : s.add(v); } c.pick[f.k] = [...s]; }
        else c.pick[f.k] = v;
        gr.querySelectorAll("button").forEach(x=>x.classList.toggle("on", f.multi ? c.pick[f.k].includes(+x.dataset.v) : +x.dataset.v === c.pick[f.k])); }); });
    $("#bfcheck").onclick = bfCheck;
  }
  $("#back").onclick = bfHome;
  $("#bffree").onclick = ()=>{ bfSetFree(!bfFree); bfTrain(c.seed); };
  window.scrollTo(0,0);
}
function bfSolution(c){
  const warn = BF_T[c.t].pig ? c.w.map(k=>BF_WARN[c.loc][k]).filter(Boolean) : [];
  return `<div class="tipbox"><b>${esc(bfName(c))}</b><p style="margin:4px 0 0">${esc(BF_T[c.t].merk)}</p>
    ${BF_T[c.t].pig ? `<p style="margin:6px 0 0">${warn.length ? `Warnzeichen in diesem Bild: ${esc(warn.join(", "))}.` : "In diesem Bild sind keine Warnzeichen zu sehen."}</p>` : ""}
    <p style="margin:6px 0 0"><b>So dokumentierst du es:</b> ${esc(bfDocAny(c))}</p><p style="margin:6px 0 0"><b>Vorgehen:</b> ${esc(bfVorgAny(c))}</p></div>`;
}
const bfCmp = k=>k ? `<p class="small"><b>Zum Vergleich, ${esc(BF_T[k].name)}:</b> ${esc(BF_T[k].merk)}</p>` : "";
function bfCheck(){
  const c = bfCur, F = bfFields(c, bfLevel); let ok = 0;
  if(bfLevel === 1 && c.pick.befund == null) return;
  F.forEach(f=>{ const gr = app.querySelector(`.bfg[data-f="${f.k}"]`), t = bfTruth(c, f), p = c.pick[f.k];
    const right = f.multi ? JSON.stringify((p || []).slice().sort()) === JSON.stringify(t) : p === t; if(right) ok++;
    gr.classList.add("done", right ? "ok" : "no");
    gr.querySelectorAll("button").forEach(b=>{ const v = +b.dataset.v, isT = f.multi ? t.includes(v) : v === t, isP = f.multi ? (p || []).includes(v) : v === p;
      b.disabled = true; if(isT) b.classList.add("good"); else if(isP) b.classList.add("bad"); }); });
  bfStat.n++; bfStatSet(c, ok === F.length);
  const wrongName = c.pick.befund != null && c.bopt[c.pick.befund] !== c.t ? c.bopt[c.pick.befund] : null;
  $("#bfcheck").remove(); $("#bffree").remove();
  $("#bffb").innerHTML = `<div class="fb ${ok === F.length ? "ok" : "no"}" role="status"><strong>${bfLevel === 1 ? (ok ? "Richtig." : "Nicht ganz.") + ` Das ist: ${esc(bfName(c))}.` : `${ok} von ${F.length} Angaben richtig.`}</strong></div>
    ${bfSolution(c)}${bfCmp(wrongName)}<button class="primary" id="bfnext">Nächster Befund</button>`;
  $("#bfnext").onclick = ()=>bfTrain();
  $("#bffb").scrollIntoView({ behavior: "smooth", block: "start" });
}

/* ------------------ Freitext automatisch auswerten ------------------ */
const BF_PH = { befund: "Name des Befunds", lage: "z. B. 3 Uhr", abst: "in mm oder limbusnah/limbusfern", gr: "in mm, z. B. 2,5", grh: "in mm, z. B. 1,5", aus: "in mm ab Limbus", tief: "in mm ab Limbus", bes: "Besonderheiten oder „keine“", vorg: "Was tust du?" };
/* Wortgruppen je Antwortmöglichkeit; die längste passende Gruppe gewinnt („nicht erhaben“ schlägt „erhaben“) */
const BF_FS = {
  form: [["rund", "kreisrund", "kreisfoermig", "rundlich"], ["oval", "laenglich", "elliptisch", "eifoermig"], ["unregelmaessig", "irregulaer", "zackig", "gelappt", "unfoermig", "bizarr", "nicht rund"]],
  rand: [["scharf", "scharf begrenzt", "klar begrenzt", "deutlich begrenzt", "glatt begrenzt", "scharfrandig", "gut abgrenzbar", "glatt"], ["unscharf", "unscharf begrenzt", "verwaschen", "ausgefranst", "diffus", "unklar begrenzt", "nicht scharf", "nicht scharf begrenzt", "schlecht abgrenzbar", "unregelmaessig begrenzt", "nicht klar begrenzt"]],
  farbe: [["hellbraun", "einheitlich hellbraun", "hell braun", "beige", "gelbbraun"], ["dunkelbraun", "einheitlich dunkelbraun", "dunkel braun", "schwarzbraun", "schwarz"], ["ungleichmaessig", "ungleichmaessig pigmentiert", "mehrfarbig", "gefleckt", "fleckig", "inhomogen", "unterschiedlich", "nicht einheitlich", "uneinheitlich"], ["kaum pigmentiert", "wenig pigmentiert", "schwach pigmentiert", "amelanotisch", "pigmentarm", "unpigmentiert", "nicht pigmentiert", "rosa", "blass"]],
  hoehe: [["flach", "plan", "eben", "nicht erhaben", "nicht prominent", "im niveau"], ["erhaben", "prominent", "knotig", "vorgewoelbt", "gewoelbt", "erhoeht", "knoten", "leicht erhaben"]],
  hhb: [["nein", "endet vor dem limbus", "vor dem limbus", "nicht auf der hornhaut", "nicht auf die hornhaut", "nicht ueber den limbus", "hornhaut frei", "limbus frei", "nur bindehaut"], ["ja", "ueber den limbus", "auf die hornhaut", "auf der hornhaut", "in die hornhaut", "hornhaut betroffen", "ueberschreitet den limbus"]],
  ring: [["boegen", "bogen", "oben und unten", "nicht geschlossen", "halbmond", "sichel", "teilweise", "kein ring", "kein geschlossener ring", "offen", "segment"], ["ring", "ringfoermig", "geschlossen", "geschlossener ring", "rundum", "zirkulaer", "komplett", "vollstaendig", "ganzer ring", "360"]],
  anz: [["einzeln", "einzelner", "einzelne", "ein fleck", "ein punkt", "einer", "nur einer", "eins", "solitaer", "1"], ["mehrere", "viele", "einige", "ein paar", "verstreut", "zahlreich", "multipel", "mehr als einer", "gruppe"]],
  abst: [["limbusnah", "am limbus", "nah am limbus", "nahe am limbus", "direkt am limbus", "limbus nah", "angrenzend"], ["limbusfern", "limbus fern", "weit vom limbus", "entfernt vom limbus", "fern"]],
};
const BF_BES = {
  iri: [["gefaess", "eigengefaess", "eigene gefaesse", "vaskularis", "blutgefaess", "durchblutet"], ["pupillenverziehung", "pupille verzogen", "verzogene pupille", "pupillenentrundung", "entrundet", "entrundung", "korektopie", "verziehung"], ["ectropion", "ektropion", "ectropium", "ektropium", "uveae", "pigmentsaum"], ["pigmentaussaat", "aussaat", "pigmentstaub", "pigmentdispersion", "satelliten", "pigmentkoernchen", "pigmentpartikel"]],
  bin: [["zyste", "zysten", "cyste", "cysten", "blaeschen", "zystisch"], ["ernaehrungsgefaess", "feeder", "gefaess", "versorgungsgefaess", "zufuehrend", "erweiterte gefaesse"]],
};
/* Felder mit Zahl: wahrer Wert in mm und Einteilung wie bei den Antwortknöpfen */
const BF_NUM = { gr: [c=>c.size, n=>n < 3 ? 0 : n <= 5 ? 1 : 2], grh: [c=>c.size, n=>n < 1.5 ? 0 : n <= 3 ? 1 : 2], aus: [c=>c.ext, n=>n < 2 ? 0 : n <= 4 ? 1 : 2], tief: [c=>c.depth, n=>n <= 1 ? 0 : n <= 2 ? 1 : 2], abst: [c=>c.limb, n=>n <= 1 ? 0 : n >= 2 ? 1 : null] };
const BF_NEG = new Set(["kein", "keine", "keinen", "keiner", "keinerlei", "ohne", "nicht"]);
const bfWm = (w, p)=>w === p || (p.length >= 5 && w.startsWith(p)) || (p.length >= 6 && Math.abs(w.length - p.length) <= (p.length >= 9 ? 2 : 1) && lev(w, p) <= (p.length >= 9 ? 2 : 1));
/* Stelle, an der die Wortgruppe p im Text steht, sonst -1 */
function bfPhrase(words, p){ const pw = p.split(" "); for(let i = 0; i + pw.length <= words.length; i++) if(pw.every((x, j)=>bfWm(words[i + j], x))) return i; return -1; }
function bfOpt(groups, text){
  const words = bfNorm(text).split(" ").filter(Boolean), sc = groups.map(g=>Math.max(0, ...g.map(p=>bfPhrase(words, p) >= 0 ? p.split(" ").length : 0)));
  const best = Math.max(...sc); return best > 0 && sc.filter(s=>s === best).length === 1 ? sc.indexOf(best) : null;
}
function bfNum(text){ const m = String(text).replace(/(\d),(\d)/g, "$1.$2").match(/\d+(?:\.\d+)?/g); return m ? m.map(Number) : []; }
/* Zahlen mit „mm“ dahinter, auch Bereiche wie „2–3 mm“ */
function bfMmVals(raw){ const out = [], re = /(\d+(?:[.,]\d+)?)(?:\s*(?:-|–|bis)\s*(\d+(?:[.,]\d+)?))?\s*(?:mm|millimeter)/gi; let m;
  while((m = re.exec(raw))){ const a = +m[1].replace(",", "."), b = m[2] ? +m[2].replace(",", ".") : a; out.push([Math.min(a, b), Math.max(a, b)]); } return out; }
const bfTol = v=>Math.max(.8, v * .4);
const bfMmClose = (raw, v)=>bfMmVals(raw).some(([a, b])=>v >= a - bfTol(v) && v <= b + bfTol(v));
const bfMmM = v=>(norm, raw)=>bfMmClose(raw, v);
/* Vorgehen: Bedingungen („bei Schmerzen …“, „falls …“) zählen nicht als Hauptmaßnahme */
function bfVorgFlags(raw){
  const kept = String(raw).toLowerCase().split(/[.;,:\n()!?]+/).map(s=>s.split(/\b(?:bei|beim|falls|wenn|sollte|sonst)\b/)[0]).join(" "), t = bfNorm(kept);
  return { v2: /sofort|notfall|noch heute|heute noch|umgehend|selben tag|gleichen tag|unverzueglich|akut|direkt zum/.test(t),
    v1: /arzt|aerzt|abklaer|ueberweis|ophthalm|klinik|operation|\bop\b/.test(t),
    v0: /doku|foto|kontroll|beobacht|harmlos|beruhig|\buv\b|sonnenbrille|traenenersatz|nichts|unbedenklich|abwarten|verlauf|visus|sehschaerfe|informier|heilt|von selbst/.test(t) };
}
const bfVorgOk = (lv, fl)=>lv === 0 ? fl.v0 && !fl.v2 : lv === 1 ? fl.v1 || fl.v2 : fl.v2;
/* Lösungspunkt Vorgehen: Dringlichkeit muss passen; ohne erkennbare Maßnahme zählen die Stichworte des Befunds */
const bfVorgM = (c, re)=>(norm, raw)=>{ const fl = bfVorgFlags(raw); return fl.v0 || fl.v1 || fl.v2 ? bfVorgOk(c.vorg, fl) : re.test(norm); };
const bfKpTest = (m, norm, raw)=>typeof m === "function" ? !!m(norm, raw) : !!(m && m.test(norm));
/* Ein Freifeld auswerten: ok, erkannt als (Text) */
function bfParseF(c, f, raw){
  const txt = String(raw || "").trim(), t = bfTruth(c, f);
  if(!txt) return { ok: false, txt: "" };
  if(f.k === "befund"){ const found = bfFind(txt), other = [...found].filter(k=>k !== c.t && !(BF_T[k].pig && BF_T[c.t].pig && BF_T[k].sus === BF_T[c.t].sus));
    return { ok: found.has(c.t) && !other.length, txt: found.size ? [...found].map(k=>BF_T[k].name).filter((n, i, a)=>a.indexOf(n) === i).join(", ") : "", other: other[0] }; }
  if(f.clock){ const h = bfNum(txt).find(n=>n >= 1 && n <= 12 && Number.isInteger(n)); return h ? { ok: h % 12 === t, txt: `${h} Uhr` } : { ok: false, txt: "" }; }
  if(f.k === "vorg"){ const fl = bfVorgFlags(txt), v = fl.v2 ? 2 : fl.v1 && !fl.v0 ? 1 : fl.v0 ? 0 : fl.v1 ? 1 : null;
    return { ok: bfVorgOk(t, fl), txt: v == null ? "" : BF_VORG[v] + (v === 0 && fl.v1 ? " (mit Arzt)" : "") }; }
  if(f.multi){ const words = bfNorm(txt).split(" ").filter(Boolean), last = f.o.length - 1, s = [];
    BF_BES[c.loc].forEach((g, i)=>{ if(g.some(p=>{ const at = bfPhrase(words, p); return at >= 0 && !words.slice(Math.max(0, at - 2), at).some(w=>BF_NEG.has(w)); })) s.push(i); });
    if(!s.length && words.some(w=>BF_NEG.has(w) || w === "nichts" || w === "unauffaellig")) s.push(last);
    return s.length ? { ok: JSON.stringify(s) === JSON.stringify(t), txt: s.map(i=>f.o[i]).join(", ") } : { ok: false, txt: "" }; }
  let v = BF_FS[f.k] ? bfOpt(BF_FS[f.k], txt) : null, how = v == null ? "" : f.o[v];
  const N = BF_NUM[f.k];
  if(v == null && N){ const n = bfNum(txt)[0], val = N[0](c);
    if(n != null){ const cat = N[1](n), ok = cat === t || (isFinite(val) && Math.abs(n - val) <= bfTol(val)); return { ok, txt: `${bfDe(n)} mm` }; } }
  return v == null ? { ok: false, txt: "" } : { ok: v === t, txt: how };
}
function bfTruthTxt(c, f){
  const t = bfTruth(c, f), N = BF_NUM[f.k], v = N && N[0](c);
  if(f.k === "befund") return bfName(c);
  if(f.clock) return `${c.hour} Uhr`;
  if(f.multi) return t.map(i=>f.o[i]).join(", ");
  return v != null && isFinite(v) ? `${f.o[t].replace(/ \(.*\)$/, "")} (ca. ${bfDe(bfR1(v))} mm)` : f.o[t];
}
function bfCheckFree(){
  const c = bfCur, F = bfFields(c, bfLevel), ins = [...app.querySelectorAll(".bfin")];
  if(!ins.some(i=>i.value.trim())){ ins[0].focus(); return; }
  c.res = F.map((f, j)=>{ ins[j].readOnly = true; return bfParseF(c, f, ins[j].value); });
  F.forEach((f, j)=>{ const r = c.res[j];
    app.querySelector(`.bfg[data-f="${f.k}"]`).insertAdjacentHTML("beforeend", `<div class="bfres small"><span>${r.txt ? "Erkannt: " + esc(r.txt) : ins[j].value.trim() ? "Nicht erkannt" : "Keine Angabe"}</span> · <span>Richtig: ${esc(bfTruthTxt(c, f))}</span> <button class="link bffix" data-j="${j}"></button></div>`); });
  bfStat.n++;
  const wrongName = c.res[0].other || null;
  $("#bfcheck").remove(); $("#bffree").remove();
  $("#bffb").innerHTML = `<div class="fb" id="bfsum" role="status"></div><p class="small">Automatisch ausgewertet. Hat die App dich falsch verstanden, tipp bei der Angabe auf „doch richtig“ oder „doch falsch“.</p>
    ${bfSolution(c)}${bfCmp(wrongName)}<button class="primary" id="bfnext">Nächster Befund</button>`;
  app.querySelectorAll(".bffix").forEach(b=>b.onclick = ()=>{ const r = c.res[+b.dataset.j]; r.ok = !r.ok; r.fixed = !r.fixed; bfFreeUpd(); });
  $("#bfnext").onclick = ()=>bfTrain();
  bfFreeUpd();
  $("#bffb").scrollIntoView({ behavior: "smooth", block: "start" });
}
function bfFreeUpd(){
  const c = bfCur, F = bfFields(c, bfLevel), ok = c.res.filter(r=>r.ok).length, all = ok === c.res.length;
  F.forEach((f, j)=>{ const r = c.res[j], gr = app.querySelector(`.bfg[data-f="${f.k}"]`); gr.classList.add("done"); gr.classList.toggle("ok", r.ok); gr.classList.toggle("no", !r.ok);
    gr.querySelector(".bffix").textContent = r.fixed ? "Korrektur zurücknehmen" : r.ok ? "doch falsch" : "doch richtig"; });
  bfStatSet(c, all);
  const s = $("#bfsum"); s.className = "fb " + (all ? "ok" : "no");
  s.innerHTML = `<strong>${bfLevel === 1 ? (all ? "Richtig." : "Nicht ganz.") + ` Das ist: ${esc(bfName(c))}.` : `${ok} von ${F.length} Angaben richtig.`}</strong>`;
}
/* Stufe 3: Text automatisch auswerten, einzelne Punkte korrigierbar */
function bfReveal(){
  const c = bfCur, inp = $("#bftxt"), txt = inp.value;
  if(!txt.trim()){ inp.focus(); return; }
  inp.readOnly = true;
  const found = bfFind(txt), norm = bfNorm(txt), K = bfKp(c), hit = found.has(c.t);
  const short = k=>BF_T[k].pig ? (BF_T[k].sus ? "Melanom-Verdacht" : "Nävus") : BF_T[k].name, other = [...new Set([...found].map(short))].filter(n=>n !== short(c.t));
  c.pre = K.map(([, m], j)=>j === 0 ? hit : bfKpTest(m, norm, txt));
  $("#bfkp").innerHTML = `<p class="small kphead"><b>Befund:</b> ${esc(bfName(c))} · ${hit ? "in deiner Antwort erkannt ✓" : "in deiner Antwort nicht gefunden"}${other.length ? `. Weitere Befundnamen in deinem Text: ${esc(other.join(", "))}.` : ""}</p>
    <p class="small kphead"><b>Automatisch ausgewertet</b> · Abgehakt ist, was die App in deinem Text gefunden hat. Falsch verstanden? Tipp den Punkt an.</p>
    <div class="kps">${K.map(([t], j)=>`<label class="kp"><input type="checkbox" data-kp="${j}"${c.pre[j] ? " checked" : ""}><span>${esc(t)}</span></label>`).join("")}</div>`;
  bfStat.n++;
  $("#bfcheck").remove();
  $("#bffb").innerHTML = `<div class="fb" id="bfsum" role="status"></div>${bfSolution(c)}<button class="primary" id="bfnext">Nächster Befund</button>`;
  app.querySelectorAll("#bfkp .kp input").forEach(b=>b.onchange = bf3Upd);
  $("#bfnext").onclick = ()=>bfTrain();
  bf3Upd();
  $("#bfkp").scrollIntoView({ behavior: "smooth", block: "start" });
}
function bf3Upd(){
  const c = bfCur, boxes = [...app.querySelectorAll("#bfkp .kp input")], got = boxes.filter(b=>b.checked).length, nameOk = boxes[0].checked, ok = nameOk && got / boxes.length >= OPEN_OK;
  boxes.forEach(b=>b.closest(".kp").classList.toggle("miss", !b.checked));
  bfStatSet(c, ok);
  const s = $("#bfsum"); s.className = "fb " + (ok ? "ok" : "no");
  s.innerHTML = `<strong>${got} von ${boxes.length} Punkten${nameOk ? "" : ", der Befund fehlt"}.</strong> ${ok ? "Gut dokumentiert." : nameOk ? "Ab drei Vierteln der Punkte zählt es als richtig." : "Ohne den richtigen Befund zählt es nicht als richtig."}`;
}

/* ------------------ Start ------------------ */
route();
initSync();
initCardSync();
initDesktop();
updateBadge();
initTour();

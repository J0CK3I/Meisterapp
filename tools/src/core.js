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


// Prüft work/test.html: node tools/check.js [testId "Fach"]  (der Bereich ergibt sich aus dem Feld ph des Tests)
const fs=require("fs"),path=require("path");let JSDOM,VirtualConsole;try{({JSDOM,VirtualConsole}=require("jsdom"))}catch(e){({JSDOM,VirtualConsole}=require(path.join(process.cwd(),"node_modules/jsdom")))}
const html=fs.readFileSync(path.join(__dirname,"../work/test.html"),"utf8"),errs=[];
const vc=new VirtualConsole();(vc.forwardTo||vc.sendTo).call(vc,console,vc.forwardTo?{jsdomErrors:"none"}:{omitJSDOMErrors:true});vc.on("jsdomError",e=>{if(!/Not implemented/.test(e.message))errs.push(e.message);});
const dom=new JSDOM(html,{virtualConsole:vc,runScripts:"dangerously",url:"https://example.org/#tests",beforeParse(w){w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=function(){};w.addEventListener("error",e=>errs.push(e.message));}});
const w=dom.window,d=w.document;
console.log("Fragenkatalog",w.eval("BANK_VERSION"),"| Tests",w.eval("TESTS.filter(n=>!n.mix).length"),"| Fragen",w.eval("TESTS.filter(n=>!n.mix).reduce((s,n)=>s+n.qs.length,0)"),"| Lernbegleiter",w.eval("LERNBEGLEITER.length"));
const q=w.eval('TESTS.filter(n=>n.src!=="mix").concat(EXAMS).flatMap(s=>s.qs.map(q=>q.id))');const dup=q.filter((x,i)=>q.indexOf(x)!==i);console.log("doppelte Fragen-IDs:",dup.length?dup:"keine");
const ids=w.eval("LERNBEGLEITER.map(b=>b.id)");console.log("doppelte Block-IDs:",ids.filter((x,i)=>ids.indexOf(x)!==i).length||"keine");
w.eval("LERNBEGLEITER.forEach(b=>chapterView('lb-'+b.id))");w.eval("lernenHome()");w.eval("kartenHome()");
w.eval("lView='zeit';lernenHome();PHASES.forEach(p=>{if(phaseCh(p.k).length)phaseView(p.k)});faecher().forEach(f=>fachView(f));lView='fach';lernenHome()");
w.eval("testPhases().forEach(p=>{area=p.k;home()});area='mix';home()");
w.eval("wdhView();wdh.pending=true;lernenHome();wdh.pending=false;lernenHome()");
const ohnePhase=w.eval("TESTS.filter(n=>!n.mix&&!PH[n.ph]).map(n=>n.id).concat(LERNBEGLEITER.filter(b=>!PH[b.phase]).map(b=>b.id))");console.log("ohne gültige Phase:",ohnePhase.length?ohnePhase:"keine");
// Rate-Hinweise: richtige Antwort zu oft die längste (Auswahlfragen mit 3+ Antworten) und zu viele Richtig/Falsch-Fragen (2 Antworten)
const LANG=`n=>{const m=n.qs.filter(q=>q.type==="mc"&&q.o.length>2),z=n.qs.filter(q=>q.type==="mc"&&q.o.length===2),l=m.filter(q=>q.o[q.a].length>Math.max(...q.o.filter((_,i)=>i!==q.a).map(s=>s.length))).length;return {id:n.id,n:m.length,p:m.length?l/m.length:0,z:z.length,zp:(m.length+z.length)?z.length/(m.length+z.length):0}}`;
const lang=w.eval(`TESTS.filter(n=>!n.mix).map(${LANG})`);
console.log("Antwortlänge auffällig (richtige Antwort in über 50 % die längste):",(x=>x.length?x.map(t=>t.id+" "+Math.round(100*t.p)+" %").join(", "):"keine")(lang.filter(t=>t.n>=6&&t.p>0.5)));
console.log("Richtig/Falsch-Anteil auffällig (über 35 % eines Tests):",(x=>x.length?x.map(t=>t.id+" "+t.z+" Fr.").join(", "):"keine")(lang.filter(t=>t.z>=2&&t.zp>0.35)));
const ID=process.argv[2];
if(ID){w.eval(`area=areaOf(getSet(${JSON.stringify(ID)}));home()`);d.querySelector(`.item[data-go="${ID}"]`).click();
 for(let g=0;g<120;g++){if(!d.querySelector(".q"))break;const qq=w.eval("run.qs[run.i]");
  if(qq.type==="open"){d.querySelector("#check").click();d.querySelectorAll(".kp input").forEach(b=>b.checked=true);}else if(qq.type==="num")d.querySelector("#numin").value=String(qq.ans).replace(".",",");else if(qq.type==="label")d.querySelector("#lblin").value=qq.ans[0];else [...d.querySelectorAll(".opt")].find(b=>b.textContent===qq.o[qq.a]).click();
  d.querySelector("#check").click();d.querySelector("#check").click();}
 console.log("Test",ID,"alle richtig beantwortet →",d.querySelector(".score").textContent);const L=w.eval(`(${LANG})(getSet(${JSON.stringify(ID)}))`);console.log("Antwortlänge: richtige Antwort in",Math.round(100*L.p),"% die längste ("+L.n+" Auswahlfragen) | Richtig/Falsch:",L.z);}
// Klausur-Simulation: jedes Modul (gemischt und Klausur 1–3) komplett richtig beantworten → muss Note 1,0 ergeben
const kl=w.eval(`SIM.mods.flatMap(m=>m.parts).filter(p=>getSet(p.test)).map(p=>{const n=getSet(p.test);return {f:p.f,min:p.min,kl:(n.kl||[]).map(l=>({n:l.length,miss:l.filter(id=>!qById(id)),dup:l.length-new Set(l).size,pts:l.map(qById).filter(Boolean).reduce((s,q)=>s+qPts(q),0)}))}})`);
kl.forEach(k=>console.log("Probeklausuren",k.f,`(${k.min} Min):`,k.kl.length?k.kl.map((x,i)=>`K${i+1} ${x.n} Fr./${x.pts} P${x.miss.length?" FEHLT "+x.miss:""}${x.dup?" DOPPELT":""}`).join(" · "):"keine"));
const mods=w.eval("SIM.mods.filter(m=>simParts(m).length).map(m=>[m.k,klCount(m)]).concat(SIM.mods.flatMap(m=>m.parts).filter(p=>getSet(p.test)&&(getSet(p.test).kl||[]).length).map(p=>['f:'+p.test,getSet(p.test).kl.length]))");
for(const [k,nk] of mods)for(let v=0;v<=nk;v++){w.eval(`simRun=null;simStart(${JSON.stringify(k)},${v})`);const n=w.eval("simRun.qs.length");
 for(let j=0;j<n;j++){w.eval(`simRun.i=${j};simQ()`);const x=w.eval(`(()=>{const q=qById(simRun.qs[${j}].id);return {t:q.type,a:q.a,ans:q.ans}})()`);
  if(x.t==="mc")d.querySelector(`.opt[data-j="${x.a}"]`).click();else{const inp=d.querySelector("#simin");inp.value=x.t==="num"?String(x.ans).replace(".",","):"Antwort";inp.dispatchEvent(new w.Event("input"));}}
 w.eval("simGrade()");d.querySelectorAll(".kp input").forEach(b=>{b.checked=true;b.dispatchEvent(new w.Event("change"));});const ev=d.querySelector("#simeval");if(ev)ev.click();
 const pts=w.eval("simRun.qs.reduce((s,x)=>s+qPts(qById(x.id)),0)"),min=w.eval(`simMin(simMod("${k}"))`);
 console.log("Simulation",w.eval(`simName(simMod("${k}"))`),"·",v?"Klausur "+v:"gemischt","|",n,"Fragen,",pts,"Punkte für",min,"Min →",d.querySelector(".score").textContent);}
w.eval("simRun=null;saveSimRun();simHome();area='es2';home();stopSimTimer()");
w.eval("openTab('klausuren')");d.querySelector('[data-kt="pk1-po"]').click();const v1=w.eval("currentView+'/'+location.hash");d.querySelector("#back").click();console.log("Bereich Klausuren:",v1,"→ zurück:",w.eval("currentView+'/'+location.hash"));
console.log("Fehler:",errs.length?errs:"keine");w.close();

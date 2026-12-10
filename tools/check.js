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
for(const ff of ["Biomedizin","Kontaktlinsenlehre"]){w.eval("fachView('"+ff+"')");if(!d.querySelector("#bfgo"))errs.push("Befunde-Eintrag fehlt bei "+ff);}w.eval("fachView('Biomedizin')");d.querySelector("#bfgo").click();
// Befunde: alle Arten zeichnen, Bildatlas und Grading-Skalen öffnen, Stufe 1 (erst Befund, dann Doku) mit richtigen Antworten, Stufe 2 Freitext mit Musterantwort und mit falschem Befundnamen
{d.querySelectorAll(".bfdet").forEach(x=>{x.open=true;x.dispatchEvent(new w.Event("toggle"));});const bfsv=d.querySelectorAll(".bfpair svg").length,K=w.eval("BF_KEYS"),bfbad=[],bfn={};
 K.forEach(t=>{for(let s=1;s<=10;s++){const c=w.eval(`bfCase(${s*97},{t:"${t}"})`);const sv=w.eval(`bfDraw(bfCase(${s*97},{t:"${t}"}))+bfDraw(bfCase(${s*97},{t:"${t}"}),true)`);if(/NaN|undefined/.test(sv))bfbad.push("Bild "+t+" "+s);if(!(c.vorg>=0&&c.vorg<=2))bfbad.push("Vorgehen "+t);if(!c.bopt||c.bopt.length!==4||c.bopt.some(k=>!k||!w.eval(`!!BF_T["${k}"]`))||!c.bopt.includes(t))bfbad.push("Auswahl "+t);
  if(w.eval(`BF_T["${t}"].pig`)){if((c.w.length>0)!==(c.eins===1))bfbad.push("eins "+t+" "+s);if(c.eins&&!c.w.includes(c.loc==="iri"?"gef":"feed"))bfbad.push("gefaess "+t+" "+s);if((c.gr===0&&c.size>=3)||(c.gr===1&&(c.size<3||c.size>5))||(c.gr===2&&c.size<=5))bfbad.push("mm "+t+" "+s);if(c.loc==="bin"&&((c.abst===0&&c.limb>1)||(c.abst===1&&c.limb<2)))bfbad.push("limbus "+t+" "+s);}
  if(w.eval(`BF_T["${t}"].grading`)&&!(c.grad>=1&&c.grad<=4&&c.vorg===(c.grad>=3?1:0)))bfbad.push("Grad "+t+" "+s);
  if(!w.eval(`bfFind(BF_T["${t}"].name).has("${t}")`))bfbad.push("Name nicht erkannt "+t);}});
 // Fotofälle: Datei vorhanden, Lösungswerte passen zu den Feldern, Texte vollständig, Musterantwort erfüllt mindestens drei Viertel der Lösungspunkte
 const PH=w.eval("BF_PH"),phT=new Set(PH.map(p=>p.t));K.forEach(t=>{if(!phT.has(t))bfbad.push("kein Foto "+t);});let phOk=0;
 PH.forEach((ph,i)=>{if(!fs.existsSync(path.join(__dirname,"..",ph.f)))bfbad.push("Fotodatei fehlt "+ph.id);if(!w.eval(`!!BF_PH_SRC["${ph.s}"]`))bfbad.push("Bildnachweis fehlt "+ph.id);
  const r=w.eval(`(()=>{const c=bfPhotoCase(BF_PH[${i}],${i+11}),T=BF_T[c.t],F=bfFields(c),txt=bfName(c)+'. '+bfDocAny(c)+' '+bfVorgAny(c),norm=bfNorm(txt),K=bfKp(c);
   const badF=F.filter(f=>{const v=bfTruth(c,f);return (Array.isArray(v)?v:[v]).some(x=>!(Number.isInteger(x)&&x>=0&&x<f.o.length));}).map(f=>f.k);
   const pts=K.filter(([,m],j)=>j===0?bfFind(txt).has(c.t):bfKpTest(m,norm,txt)).length;
   return {c,badF,pts,n:K.length,s:bfDraw(c)+bfDraw(c,true)+bfDocAny(c)+bfVorgAny(c)+bfCredit(c)+K.map(k=>k[0]).join(),pig:!!T.pig,grading:!!T.grading};})()`);
  const c=r.c;if(/NaN|undefined|null/.test(r.s))bfbad.push("Fototext "+ph.id);if(r.badF.length)bfbad.push("Feld "+r.badF.join("/")+" "+ph.id);if(!(c.vorg>=0&&c.vorg<=2))bfbad.push("Vorgehen "+ph.id);
  if(r.pig){if((c.w.length>0)!==(c.eins===1))bfbad.push("eins "+ph.id);if(c.eins&&!c.w.includes(c.loc==="iri"?"gef":"feed"))bfbad.push("gefaess "+ph.id);if((c.gr===0&&c.size>=3)||(c.gr===1&&(c.size<3||c.size>5))||(c.gr===2&&c.size<=5))bfbad.push("mm "+ph.id);if(c.loc==="bin"&&((c.abst===0&&c.limb>1)||(c.abst===1&&c.limb<2)))bfbad.push("limbus "+ph.id);}
  if(r.grading&&!(c.grad>=1&&c.grad<=4&&c.vorg===(c.grad>=3?1:0)))bfbad.push("Grad "+ph.id);
  if(c.grh!=null&&((c.grh===0&&c.size>=1.5)||(c.grh===1&&(c.size<1.5||c.size>3))||(c.grh===2&&c.size<=3)))bfbad.push("Narbe mm "+ph.id);if(c.aus!=null&&((c.aus===0&&c.ext>=2)||(c.aus===1&&(c.ext<2||c.ext>4))||(c.aus===2&&c.ext<=4)))bfbad.push("Ausdehnung "+ph.id);
  if(r.pts/r.n>=0.75)phOk++;else bfbad.push("Foto-Musterantwort "+ph.id+" "+r.pts+"/"+r.n);});
 let ok1=0;d.querySelector('.bflv[data-lv="1"]').click();for(let i=0;i<80;i++){const c=w.eval("bfCur");bfn[c.t]=1;const F=w.eval("bfFields(bfCur)");
  const pick=f=>{const t=w.eval(`bfTruth(bfCur,bfFields(bfCur).find(x=>x.k==='${f.k}'))`);(Array.isArray(t)?t:[t]).forEach(v=>{const b=d.querySelector('.bfg[data-f="'+f.k+'"] button[data-v="'+v+'"]');if(b)b.click();else bfbad.push("Button "+f.k+" "+c.t);});};
  if(d.querySelectorAll(".bfg").length!==1)bfbad.push("Doku-Felder schon vor dem Befund "+c.t);pick(F[0]);d.querySelector("#bfcheck").click();if(!/Richtig\./.test(d.querySelector("#bfname").textContent))bfbad.push("Name "+c.t);
  F.slice(1).forEach(pick);d.querySelector("#bfcheck").click();const fb=d.querySelector("#bffb").textContent;if(/(\d+) von \1 Angaben/.test(fb))ok1++;else bfbad.push("Stufe 1 "+c.t+" "+c.seed);d.querySelector("#bfnext").click();}
 d.querySelector("#back").click();d.querySelector('.bflv[data-lv="2"]').click();let ok2=0,neg2=0;for(let i=0;i<60;i++){const c=w.eval("bfCur");const wrong=i%2===1;d.querySelector("#bftxt").value=wrong?w.eval("BF_T[bfCur.bopt.find(k=>k!==bfCur.t)].name")+" um 3 Uhr, 2 mm, Foto und Kontrolle":w.eval("bfName(bfCur)+'. '+bfDocAny(bfCur)+' '+bfVorgAny(bfCur)");d.querySelector("#bfcheck").click();const good=/Gut dokumentiert/.test(d.querySelector("#bffb").textContent);if(wrong){if(good)bfbad.push("Stufe 2 falscher Name ok "+c.t);else neg2++;}else{if(good)ok2++;else bfbad.push("Stufe 2 "+c.t+" "+c.seed);}d.querySelector("#bfnext").click();}
 console.log("Befunde:",K.length,"Arten,",PH.length,"Fotos (Musterantwort ok:",phOk+"),",bfsv,"Bilder in Atlas und Skalen | Stufe 1:",ok1,"/ 80 fehlerfrei | Stufe 2 Freitext: Musterantwort",ok2,"/ 30 richtig, falscher Befund",neg2,"/ 30 abgelehnt | im Training gesehen:",Object.keys(bfn).length,"Arten | Unstimmigkeiten:",bfbad.length?bfbad.slice(0,6).join(", "):"keine");}
console.log("Fehler:",errs.length?errs:"keine");w.close();

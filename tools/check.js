// Prüft work/test.html: node tools/check.js [testId "Fach"]  (der Bereich ergibt sich aus dem Feld ph des Tests)
const fs=require("fs"),path=require("path");let JSDOM;try{({JSDOM}=require("jsdom"))}catch(e){({JSDOM}=require(path.join(process.cwd(),"node_modules/jsdom")))}
const html=fs.readFileSync(path.join(__dirname,"../work/test.html"),"utf8"),errs=[];
const dom=new JSDOM(html,{runScripts:"dangerously",url:"https://example.org/#tests",beforeParse(w){w.scrollTo=()=>{};w.HTMLElement.prototype.scrollIntoView=function(){};w.addEventListener("error",e=>errs.push(e.message));}});
const w=dom.window,d=w.document;
console.log("Fragenkatalog",w.eval("BANK_VERSION"),"| Tests",w.eval("TESTS.filter(n=>!n.mix).length"),"| Fragen",w.eval("TESTS.filter(n=>!n.mix).reduce((s,n)=>s+n.qs.length,0)"),"| Lernbegleiter",w.eval("LERNBEGLEITER.length"));
const q=w.eval('TESTS.filter(n=>n.src!=="mix").concat(EXAMS).flatMap(s=>s.qs.map(q=>q.id))');const dup=q.filter((x,i)=>q.indexOf(x)!==i);console.log("doppelte Fragen-IDs:",dup.length?dup:"keine");
const ids=w.eval("LERNBEGLEITER.map(b=>b.id)");console.log("doppelte Block-IDs:",ids.filter((x,i)=>ids.indexOf(x)!==i).length||"keine");
w.eval("LERNBEGLEITER.forEach(b=>chapterView('lb-'+b.id))");w.eval("lernenHome()");w.eval("kartenHome()");
w.eval("lView='zeit';lernenHome();PHASES.forEach(p=>{if(phaseCh(p.k).length)phaseView(p.k)});faecher().forEach(f=>fachView(f));lView='fach';lernenHome()");
w.eval("testPhases().forEach(p=>{area=p.k;home()});area='mix';home()");
w.eval("wdhView();wdh.pending=true;lernenHome();wdh.pending=false;lernenHome()");
const ohnePhase=w.eval("TESTS.filter(n=>!n.mix&&!PH[n.ph]).map(n=>n.id).concat(LERNBEGLEITER.filter(b=>!PH[b.phase]).map(b=>b.id))");console.log("ohne gültige Phase:",ohnePhase.length?ohnePhase:"keine");
const ID=process.argv[2];
if(ID){w.eval(`area=areaOf(getSet(${JSON.stringify(ID)}));home()`);d.querySelector(`.item[data-go="${ID}"]`).click();
 for(let g=0;g<120;g++){if(!d.querySelector(".q"))break;const qq=w.eval("run.qs[run.i]");
  if(qq.type==="num")d.querySelector("#numin").value=String(qq.ans).replace(".",",");else if(qq.type==="label")d.querySelector("#lblin").value=qq.ans[0];else [...d.querySelectorAll(".opt")].find(b=>b.textContent===qq.o[qq.a]).click();
  d.querySelector("#check").click();d.querySelector("#check").click();}
 console.log("Test",ID,"alle richtig beantwortet →",d.querySelector(".score").textContent);}
console.log("Fehler:",errs.length?errs:"keine");

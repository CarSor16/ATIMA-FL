// Functional presentation tests. These small fixtures are never production results.
const assert=require("node:assert/strict");
const fs=require("node:fs"),vm=require("node:vm"),path=require("node:path");
const base=path.resolve(__dirname,"../../src/atima_fl/ui/static");
class Element{
  constructor(tag){this.tagName=tag.toUpperCase();this.children=[];this.attributes={};this.dataset={};this.style={setProperty:(name,value)=>{this.style[name]=String(value);}};this.listeners={};this.className="";this._text="";this._value="";this.checked=false;this.disabled=false;this.classList={toggle:(name,force)=>{let tokens=new Set(this.className.split(/\s+/).filter(Boolean));const enabled=force??!tokens.has(name);enabled?tokens.add(name):tokens.delete(name);this.className=[...tokens].join(" ");return enabled;},add:name=>this.classList.toggle(name,true),contains:name=>this.className.split(/\s+/).includes(name)};}
  append(...nodes){for(const child of nodes){child.parentElement=this;this.children.push(child);}}
  replaceChildren(...nodes){this.children=[];this._text="";this.append(...nodes);}
  set textContent(value){this._text=String(value);this.children=[];}
  get textContent(){return this._text+this.children.map(child=>child.textContent).join("");}
  get firstChild(){return this.children[0];}
  get lastChild(){return this.children.at(-1);}
  get options(){return this.children.filter(child=>child.tagName==="OPTION");}
  get selectedOptions(){return this.options.filter(option=>option.value===this.value);}
  set value(value){this._value=String(value);}
  get value(){return this._value;}
  setAttribute(key,value){this.attributes[key]=String(value);if(key==="class")this.className=String(value);if(key.startsWith("data-"))this.dataset[key.slice(5).replace(/-([a-z])/g,(_,c)=>c.toUpperCase())]=String(value);}
  getAttribute(key){return this.attributes[key]??null;}
  addEventListener(event,fn){(this.listeners[event]??=[]).push(fn);}
  dispatch(event){for(const fn of this.listeners[event]||[])fn({key:"",preventDefault(){}});}
  focus(){this.focused=true;}
  descendants(){return this.children.flatMap(child=>[child,...child.descendants()]);}
  matches(selector){if(selector.startsWith("["))return this.attributes[selector.slice(1,-1)]!==undefined;if(selector.startsWith("."))return this.classList.contains(selector.slice(1));return this.tagName===selector.toUpperCase();}
  querySelectorAll(selector){const parts=selector.split(" ");return this.descendants().filter(child=>{if(!child.matches(parts.at(-1)))return false;let parent=child.parentElement;for(let i=parts.length-2;i>=0;i--){while(parent&&!parent.matches(parts[i]))parent=parent.parentElement;if(!parent)return false;parent=parent.parentElement;}return true;});}
  querySelector(selector){return this.querySelectorAll(selector)[0]||null;}
}
const ids=new Map(),body=new Element("body"),html=fs.readFileSync(path.join(base,"index.html"),"utf8");
for(const match of html.matchAll(/<([a-z]+)([^>]*id="([^"]+)"[^>]*)>/g)){
  const element=new Element(match[1]);element.id=match[3];for(const attr of match[2].matchAll(/([\w-]+)="([^"]*)"/g))element.setAttribute(attr[1],attr[2]);ids.set(element.id,element);body.append(element);
}
for(const match of html.matchAll(/<button[^>]*(data-analysis-mode="([^"]+)"[^>]*|data-analysis-tab="([^"]+)"[^>]*)>/g)){
  if(match[3])continue;const element=new Element("button");element.setAttribute("data-analysis-mode",match[2]);body.append(element);
}
const document={body,documentElement:{dataset:{}},getElementById:id=>ids.get(id),createElement:tag=>new Element(tag),createElementNS:(_,tag)=>new Element(tag),querySelectorAll:selector=>body.querySelectorAll(selector)};
const context=vm.createContext({document,localStorage:{getItem(){return null;}},console});
vm.runInContext(fs.readFileSync(path.join(base,"i18n.js"),"utf8"),context);
const source=fs.readFileSync(path.join(base,"app.js"),"utf8").split("\nsetTheme(theme);\n")[0];vm.runInContext(source,context);
vm.runInContext(fs.readFileSync(path.join(base,"analysis-core.js"),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(base,"results.js"),"utf8"),context);
vm.runInContext(fs.readFileSync(path.join(base,"fl-diagnostics.js"),"utf8"),context);
const evaluate=script=>vm.runInContext(script,context),plain=value=>JSON.parse(JSON.stringify(value));
function run(id,attack="none"){
  return {id,status:"complete",round:5,classes:["benign","dos"],config:{dataset:"edge_iiot",model:"mlp",attack,seed:1,rounds:5,dataset_params:{task:"prepared_5"}},dataset_identity:{task:"prepared_5",hashes:Object.fromEntries(["train","validation","test","feature_schema.json","label_mapping.json","preprocessor.json"].map(key=>[key,key+"-same"]))},metrics:{test:{accuracy:.6,macro_f1:.55,weighted_f1:.57,balanced_accuracy:.58,mcc:.2,loss:.9,samples:5,per_class:{benign:{precision:.7,recall:2/3,"f1-score":.6,support:3},dos:{precision:.5,recall:.5,"f1-score":.5,support:2}},confusion_matrix:[[2,1],[1,1]]}},history:[{round:1,macro_f1:.7,loss:.8},{round:3,macro_f1:.6,loss:.9},{round:4,loss:1},{round:5,macro_f1:.8,loss:.7}]};
}
context.a=run("Baseline_MLP");context.b=run("LabelFlip_MLP","label_flip");context.b.baseline_id=context.a.id;
let checks=0;function check(name,fn){fn();checks++;console.log("OK "+name);}
check("paired metadata is still subject to dataset compatibility",()=>{assert.equal(evaluate("manualWarnings(a,b).compatible"),true);context.bad=structuredClone(context.b);context.bad.dataset_identity.hashes.test="different";assert.equal(evaluate("manualWarnings(a,bad).compatible"),false);assert.equal(evaluate("verifiedPair(bad,new Map([[a.id,a]]))"),false);context.bad=structuredClone(context.b);context.bad.config.model="lopez_cnn";assert.equal(evaluate("manualWarnings(a,bad).compatible"),true);assert.equal(evaluate("verifiedPair(bad,new Map([[a.id,a]]))"),false);});
check("missing audit, task/order/support/sample mismatches fail closed",()=>{
  for(const mutate of [r=>delete r.dataset_identity.task,r=>r.dataset_identity.task="binary",r=>r.classes.reverse(),r=>delete r.classes,r=>r.metrics.test.samples=6,r=>r.metrics.test.per_class.dos.support=3,r=>delete r.dataset_identity.hashes.train]){
    context.bad=structuredClone(context.b);mutate(context.bad);assert.equal(evaluate("manualWarnings(a,bad).compatible"),false);
  }
});
check("matching wrong support totals are blocked",()=>{context.aa=structuredClone(context.a);context.bb=structuredClone(context.b);context.aa.metrics.test.samples=context.bb.metrics.test.samples=10;assert.equal(evaluate("manualWarnings(aa,bb).compatible"),false);});
check("percentage points, numeric MCC/loss, improvement directions and absent values",()=>{assert.equal(evaluate("deltaScore(.7,.8)"),"-10.00 pp");assert.equal(evaluate("deltaScore(.9,.8,false)"),"+0.1000");assert.equal(evaluate("metricDirection('loss',.9,.7)"),"improved");assert.equal(evaluate("metricDirection('macro_f1',.9,.7)"),"degraded");assert.equal(evaluate("metricDirection('mcc',null,.2)"),"unavailable");assert.equal(evaluate("deltaScore(null,.8)"),"—");});
check("search/filter matches recorded metadata only",()=>{assert.equal(evaluate("resultMatches(b,'LABELFLIP',{model:'mlp'})"),true);assert.equal(evaluate("resultMatches(b,'',{model:'lopez_cnn'})"),false);assert.equal(evaluate("resultMatches(b,'',{task:'binary'})"),false);});
check("missing validation observations create gaps and delta uses common rounds",()=>{assert.deepEqual(plain(evaluate("roundSegments(roundSeries(a,'macro_f1',0)).map(segment=>segment.map(p=>p.round))")),[[1],[3],[5]]);assert.deepEqual(plain(evaluate("roundDelta([{round:1,value:.8},{round:3,value:.7}],[{round:2,value:.9},{round:3,value:.5}])")),[{round:3,value:-.19999999999999996}]);});
check("validation chart has separate delta scale, range checks, keyboard points and real controls",()=>{
  const chart=evaluate("roundChart(b,a,true,true)");assert.equal(chart.querySelectorAll("polyline").length,6);assert.equal(chart.querySelectorAll("circle").length,6);
  const boxes=chart.querySelectorAll("input");boxes[2].checked=true;boxes[2].dispatch("change");assert.equal(chart.querySelectorAll("svg").length,2);
  boxes[3].value="3";boxes[4].value="3";boxes[4].dispatch("change");assert.equal(chart.querySelectorAll("circle").length,3);
  const point=chart.querySelector("circle");point.dispatch("focus");assert.ok(chart.textContent.includes("Round 3: 60.00%"));
  boxes[3].value="4";boxes[4].dispatch("change");assert.equal(chart.querySelectorAll("svg").length,0);assert.ok(chart.textContent.includes("valid round range"));
});
check("normalized zero rows remain missing, matrix differences are neutral and gated",()=>{
  assert.deepEqual(plain(evaluate("matrixCells([[0,0],[1,3]],true)")),[[null,null],[.25,.75]]);
  let view=evaluate("matrixAnalysis(a,b,true)");assert.equal(view.querySelectorAll("table").length,3);assert.ok(view.textContent.includes("Difference matrix"));view.querySelector("input").checked=true;view.querySelector("input").dispatch("change");assert.ok(view.textContent.includes("pp"));
  view=evaluate("matrixAnalysis(a,b,false)");assert.equal(view.querySelectorAll("table").length,2);assert.ok(!view.textContent.includes("Difference matrix"));
  context.bad=structuredClone(context.b);context.bad.metrics.test.confusion_matrix[0][0]=900;assert.equal(evaluate("validMatrix(bad)"),false);
});
check("per-class plot uses audited order and selectable precision/recall/F1/support",()=>{const view=evaluate("perClassAnalysis(a,b,true)");assert.equal(view.querySelectorAll("select")[0].options.length,4);assert.ok(view.querySelectorAll("strong").find(item=>item.textContent==="dos"));const select=view.querySelector("select");select.value="support";select.dispatch("change");assert.ok(view.textContent.includes("A · 3"));const support=evaluate("perClassAnalysis(a,null,false,true)");assert.equal(support.querySelectorAll("select").length,0);assert.ok(support.textContent.includes("Recorded test support only"));});
check("mode/filter/verified pair opens real A/B and incompatible imports stay individual",()=>{
  evaluate("analysisMode='ab';availableResults=[a,b];chosenComparison={first:a.id,second:b.id};updateFilterChoices();initializeAnalysisControls();updateManualComparison(availableResults)");assert.ok(ids.get("performance-overview").textContent.includes("Δ B − A"));
  const pair=ids.get("result-comparisons").querySelector("button");pair.dispatch("click");assert.equal(evaluate("analysisMode"),"ab");assert.equal(evaluate("chosenComparison.first"),context.a.id);
  context.third=structuredClone(context.a);context.third.id="Other_Clean";
  evaluate("availableResults=[a,b,third];chosenComparison={first:b.id,second:third.id};updateManualComparison(availableResults)");assert.ok(ids.get("manual-comparison-output").textContent.includes("descriptive A/B"));
  ids.get("filter-model").value="no-model";evaluate("refreshManualFromChoices()");assert.equal(ids.get("compare-experiment-a").options.length,1);assert.ok(ids.get("analysis-panel").textContent.includes("Select an imported"));
  delete context.bad.dataset_identity.task;
  evaluate("clearResultFilters();availableResults=[a,bad];chosenComparison={first:a.id,second:bad.id};updateManualComparison(availableResults)");assert.ok(ids.get("manual-comparison-output").textContent.includes("Comparison blocked"));assert.equal(ids.get("analysis-panel").querySelectorAll("svg").length,2);assert.ok(!ids.get("analysis-panel").textContent.includes("Δ B − A"));
});
check("Italian renders current controls and numeric semantics without modifying runs",()=>{const before=JSON.stringify(context.a);evaluate("currentLanguage='it';performanceOverview(a,b,true)");assert.ok(ids.get("performance-overview").textContent.includes("Prestazioni del classificatore"));assert.ok(ids.get("performance-overview").textContent.includes("migliorate")||ids.get("performance-overview").textContent.includes("invariate"));assert.equal(JSON.stringify(context.a),before);});
check("only-compatible filter and saved view controls survive local refresh",()=>{
  context.bad=structuredClone(context.b);context.bad.id="Other_Task";context.bad.dataset_identity.task="binary";
  evaluate("currentLanguage='en';clearResultFilters();analysisMode='ab';availableResults=[a,b,bad];chosenComparison={first:a.id,second:bad.id};updateFilterChoices();updateManualComparison(availableResults)");
  ids.get("only-compatible").checked=true;evaluate("refreshManualFromChoices()");assert.equal(evaluate("chosenComparison.second"),context.b.id);assert.equal(ids.get("compare-experiment-b").options.length,2);
  const tab=ids.get("tab-classes");tab.dispatch("click");let choice=ids.get("analysis-panel").querySelector("select");choice.value="precision";choice.dispatch("change");evaluate("renderAnalysis()");assert.equal(ids.get("analysis-panel").querySelector("select").value,"precision");
  evaluate("matrixNormalized=true");assert.equal(evaluate("matrixAnalysis(a,b,true)").querySelector("input").checked,true);
});
check("federated telemetry has real evidence, paired zoom and legacy no-data behavior",()=>{
  context.a.metrics.federated={rounds:[
    {round:1,reported_malicious_mass_fraction:0,actual_malicious_mass_fraction:0,global_step_l2:1.2,mean_client_update_l2:1.5,attack_applied_clients:0,count_mismatch_clients:0},
    {round:2,reported_malicious_mass_fraction:0,actual_malicious_mass_fraction:0,global_step_l2:.9,mean_client_update_l2:1.1,attack_applied_clients:0,count_mismatch_clients:0}
  ]};
  context.b.metrics.federated={rounds:[
    {round:1,reported_malicious_mass_fraction:0,actual_malicious_mass_fraction:0,global_step_l2:1.2,mean_client_update_l2:1.5,attack_applied_clients:0,count_mismatch_clients:0},
    {round:2,reported_malicious_mass_fraction:.55,actual_malicious_mass_fraction:.2,global_step_l2:2.0,mean_client_update_l2:2.5,attack_applied_clients:1,count_mismatch_clients:1}
  ]};
  const view=evaluate("federatedAnalysis(a,b)");
  assert.equal(view.querySelectorAll("svg").length,1);
  assert.equal(view.querySelectorAll("circle").length,4);
  assert.ok(view.textContent.includes("55.00%"));
  const zoom=view.querySelectorAll("button").find(btn=>btn.textContent==="Zoom +");
  zoom.dispatch("click");assert.equal(view.querySelectorAll("circle").length,2);
  const legacy=structuredClone(context.a);delete legacy.metrics.federated;context.legacy=legacy;
  const empty=evaluate("federatedAnalysis(legacy,null)");
  assert.ok(empty.textContent.includes("Historical experiments"));
});

{
  const value=evaluate("testMetrics({metrics:{test:{per_class:{benign:{support:10,recall:1,precision:1},dos:{support:10,recall:0.5,precision:0.75},infog:{support:10,recall:0.9,precision:0.25}}}}})");
  assert.equal(value.macro_precision,(1+0.75+0.25)/3);
  assert.equal(value.worst_supported_recall,0.5);
  assert.ok(Math.abs(value.intrusion_miss_rate-0.3)<1e-12);
  assert.equal(value.benign_false_alarm_rate,0);
  assert.equal(evaluate("testMetrics({})"),null);
}
check("results explorer groups by taxonomy and Dirichlet alpha without changing runs",()=>{
  context.groupA=run("ALIE_Seed0","alie");
  context.groupB=run("ALIE_Seed1","alie");
  context.groupA.group={family:"Byzantine / aggregation disruption",attack:"alie",
    campaign_date:"2026-10-28",distribution:"Non-IID",partition_detail:"Dirichlet alpha=0.1",
    model:"mlp",dataset:"edge_iiot",task:"prepared_5"};
  context.groupB.group={...context.groupA.group,partition_detail:"Dirichlet alpha=0.5"};
  const originalA=JSON.stringify(context.groupA),originalB=JSON.stringify(context.groupB);
  ids.get("group-results-enabled").checked=true;
  evaluate("renderResults([groupA,groupB])");
  const root=ids.get("results-list");
  assert.equal(root.children.length,1); // One taxonomy family
  assert.equal(root.children[0].querySelectorAll("details").length,4);
  assert.ok(root.textContent.includes("Dirichlet alpha=0.1"));
  assert.ok(root.textContent.includes("Dirichlet alpha=0.5"));
  assert.equal(JSON.stringify(context.groupA),originalA);
  assert.equal(JSON.stringify(context.groupB),originalB);
});
check("new Results modes remain optional and do not alter paired A/B selection",()=>{
  ids.get("group-results-enabled").checked=false;
  ids.get("research-focus-enabled").checked=false;
  context.focusClean=run("FocusClean","none");
  context.focusAttack=run("FocusAttack","model_replacement");
  context.focusOther=run("Other","random_byzantine");
  context.focusClean.group={attack:"none",family:"Clean baseline"};
  context.focusAttack.group={attack:"model_replacement",family:"Backdoor"};
  context.focusOther.group={attack:"random_byzantine",family:"Byzantine / aggregation disruption"};
  const originals=[context.focusClean,context.focusAttack,context.focusOther].map(v=>JSON.stringify(v));
  evaluate("renderResults([focusClean,focusAttack,focusOther])");
  const root=ids.get("results-list");
  assert.equal(root.children.length,3); // Original flat view, all runs.
  assert.ok(!ids.get("research-focus-enabled").checked);
  assert.ok(!ids.get("group-results-enabled").checked);
  ids.get("research-focus-enabled").checked=true;
  ids.get("research-focus-enabled").dispatch("change");
  assert.equal(root.children.length,2); // Clean and selected ModelReplacement; excludes other.
  assert.ok(root.textContent.includes("FocusClean"));
  assert.ok(root.textContent.includes("FocusAttack"));
  assert.ok(!root.textContent.includes("Other"));
  const selections=ids.get("research-focus-choices").querySelectorAll("input");
  assert.equal(selections.length,9);
  ids.get("group-results-enabled").checked=true;
  ids.get("group-results-enabled").dispatch("change");
  assert.equal(root.children.length,2); // Two family groups
  ids.get("research-focus-enabled").checked=false;
  ids.get("research-focus-enabled").dispatch("change");
  ids.get("group-results-enabled").checked=false;
  ids.get("group-results-enabled").dispatch("change");
  assert.equal(root.children.length,3);
  assert.deepEqual([context.focusClean,context.focusAttack,context.focusOther].map(v=>JSON.stringify(v)),originals);
});
check("multi-seed aggregation handles missing metrics and uses sample SD",()=>{
  const v=plain(evaluate("seedStats([0.2,0.4,null,NaN])"));
  assert.equal(v.n,2);assert.ok(Math.abs(v.mean-0.3)<1e-12);
  assert.ok(Math.abs(v.sd-Math.sqrt(.02))<1e-12);
  assert.equal(evaluate("seedStats([null]).mean"),null);
  assert.equal(evaluate("seedStats([.2]).sd"),null);
  assert.equal(evaluate("seedMetricRows([{v:.1}],[['delta',r=>r.v,true]],true)[0][1]"),"10.00 pp");
});
check("cohorts use distinct condition keys and actual seeds, with duplicates explicit",()=>{
  context.s0=run("LCG_seed0","local_class_gradient");
  context.s1=run("LCG_seed1","local_class_gradient");
  context.dup=structuredClone(context.s1);context.dup.id="LCG_seed1_duplicate";
  context.other=structuredClone(context.s1);context.other.id="Other_partition";
  context.invalid=structuredClone(context.s1);context.invalid.id="No_audit";
  context.s0.config.seed=0;context.s1.config.seed=1;
  context.s0.seed_condition=context.s1.seed_condition=context.dup.seed_condition={key:"condition-one",reason:null};
  context.other.seed_condition={key:"different-partition",reason:null};
  context.invalid.seed_condition={key:null,reason:"Missing assignment hash"};
  context.dup.config.seed=1;
  const facts=plain(evaluate("(()=>{const c=seedCohorts([s0,s1,dup,other,invalid]);return {groups:c.groups.size,excluded:c.excluded,buckets:seedBuckets([...c.groups.values()][0]).map(([s,r])=>[s,r.length])};})()"));
  assert.equal(facts.groups,2);assert.equal(facts.excluded.length,1);
  assert.deepEqual(facts.buckets,[[0,1],[1,2]]);
  const differentSupport=structuredClone(context.s1);
  differentSupport.id="different_support";differentSupport.metrics.test.samples=6;
  differentSupport.metrics.test.per_class.dos.support=3;context.differentSupport=differentSupport;
  assert.equal(evaluate("seedCohorts([s0,differentSupport]).groups.size"),2);
});
check("multi-seed curves count observed seed values per actual round and preserve gaps",()=>{
  context.s0.history=[{round:1,macro_f1:.4},{round:3,macro_f1:.6}];
  context.s1.history=[{round:1,macro_f1:.8},{round:2,macro_f1:.7}];
  const rows=plain(evaluate("seedRoundStats([s0,s1],'macro_f1')"));
  assert.deepEqual(rows.map(r=>[r.round,r.n]),[[1,2],[2,1],[3,1]]);
  assert.ok(Math.abs(rows[0].mean-.6)<1e-12);
  assert.equal(evaluate("seedEvasion(s0)"),.5);
});
check("automatic multi-seed panel uses all unambiguous seeds with no manual seed controls",()=>{
  ids.get("seed-analysis-enabled").checked=false;
  evaluate("renderResults([s0,s1,dup,other,invalid])");
  assert.equal(ids.get("seed-analysis-content").classList.contains("hidden"),true);
  ids.get("seed-analysis-enabled").checked=true;
  ids.get("seed-analysis-enabled").dispatch("change");
  const cohort=ids.get("seed-cohort-choice");
  cohort.value=cohort.options[1].value;cohort.dispatch("change");
  assert.ok(ids.get("seed-analysis-output").textContent.includes("Only one seed available"));
  assert.ok(ids.get("seed-analysis-selection").textContent.includes("Ambiguous duplicate seeds excluded"));
  assert.equal(ids.get("seed-analysis-selection").querySelectorAll("select").length,0);
  assert.deepEqual(plain(evaluate("seedChosen('fixture',[s0,s1,dup]).map(r=>r.config.seed)")),[0]);
  assert.deepEqual(plain(evaluate("seedChosen('fixture',[s0,s1]).map(r=>r.config.seed)")),[0,1]);
  assert.ok(ids.get("seed-analysis-output").textContent.includes("Final test metrics across seeds"));
  assert.ok(ids.get("seed-analysis-output").textContent.includes("Metadata-matched attack minus clean"));
  ids.get("seed-analysis-enabled").checked=false;
  ids.get("seed-analysis-enabled").dispatch("change");
  assert.ok(ids.get("seed-analysis-content").classList.contains("hidden"));
});
check("custom panel permutations are valid and never drop or duplicate a section",()=>{
  assert.equal(evaluate("validResultsOrder(RESULTS_LAYOUT_DEFAULT)"),true);
  assert.equal(evaluate("validResultsOrder(['bad'])"),false);
  assert.deepEqual(plain(evaluate("moveResultsPanel(RESULTS_LAYOUT_DEFAULT,'detail-region',-1)")),
    ["seed-results-panel","detail-region","performance-region","individual-reports-region"]);
  assert.deepEqual(plain(evaluate("moveResultsPanel(RESULTS_LAYOUT_DEFAULT,'seed-results-panel',-1)")),
    plain(evaluate("RESULTS_LAYOUT_DEFAULT")));
});
check("automatic cohorts show the matched clean mean using exactly the same seeds",()=>{
  context.lcg0=structuredClone(context.s0);context.lcg1=structuredClone(context.s1);
  context.lcg0.config.partition=context.lcg1.config.partition="dirichlet";
  context.lcg0.config.partition_params=context.lcg1.config.partition_params={alpha:.5};
  context.lcg0.config.malicious_clients=context.lcg1.config.malicious_clients=[0];
  context.lcg0.config.attack=context.lcg1.config.attack="local_class_gradient";
  context.clean0=run("CleanSeed0");context.clean0.config.seed=0;context.clean0.config.partition="dirichlet";
  context.clean0.metrics.test.macro_f1=.8;context.lcg0.baseline_id="CleanSeed0";
  context.clean1=run("CleanSeed1");context.clean1.config.seed=1;context.clean1.config.partition="dirichlet";
  context.clean1.metrics.test.macro_f1=.9;context.lcg1.baseline_id="CleanSeed1";
  context.lcg0.metrics.test.macro_f1=.4;context.lcg1.metrics.test.macro_f1=.6;
  const all=plain(evaluate("seedComparisonRows(seedMatched([lcg0,lcg1],[clean0,clean1]),[['Macro-F1',r=>testMetrics(r).macro_f1,true]])"));
  assert.equal(all[0][1],"85.00%");assert.equal(all[0][2],"50.00%");assert.equal(all[0][3],"-35.00 pp");assert.equal(all[0][5],"2/2");
  context.clean1.config.seed=2;
  const partial=plain(evaluate("seedComparisonRows(seedMatched([lcg0,lcg1],[clean0,clean1]),[['Macro-F1',r=>testMetrics(r).macro_f1,true]])"));
  assert.equal(partial[0][1],"80.00%");assert.equal(partial[0][2],"40.00%");assert.equal(partial[0][5],"1/1");
  ids.get("seed-analysis-enabled").checked=true;
  evaluate("renderResults([lcg0,lcg1,clean0,clean1])");
  assert.ok(ids.get("seed-cohort-overview").textContent.includes("LCG · Non-IID · α=0.5"));
  assert.ok(ids.get("seed-cohort-overview").textContent.includes("Matched 1 seeds"));
  assert.ok(ids.get("seed-cohort-choice").value);
  ids.get("seed-analysis-enabled").checked=false;
  ids.get("seed-analysis-enabled").dispatch("change");
  assert.ok(ids.get("seed-analysis-content").classList.contains("hidden"));
});
check("portable matrix analysis weights seeds equally and preserves unsupported classes",()=>{
  const result=plain(evaluate("ATIMAAnalysis.meanMatrices([[[1,1],[0,0]],[[9,1],[2,2]]])"));
  assert.ok(Math.abs(result[0][0].mean-.7)<1e-12);
  assert.equal(result[1][0].mean,.5);assert.equal(result[1][0].n,1);
  const paired=plain(evaluate("ATIMAAnalysis.pairedMatrices([[[[1,1],[0,0]],[[0,2],[1,1]]],[[[9,1],[2,2]],[[5,5],[0,4]]]])"));
  assert.equal(paired[1][0].delta.n,1);assert.equal(paired[1][0].delta.mean,-.5);
  assert.ok(Math.abs(paired[0][0].delta.mean+.45)<1e-12);
  const view=evaluate("seedMatrixSummary([a,b],[{run:b,clean:a}])");
  assert.ok(view.textContent.includes("Mean normalized confusion matrices"));
  assert.ok(view.textContent.includes("Matched seed counts per true class"));
  assert.equal(view.querySelectorAll("table").length,5);
});
check("campaign completeness distinguishes missing seeds, duplicates, selection and baseline coverage",()=>{
  const coverage=plain(evaluate("ATIMAAnalysis.campaignCoverage([0,1,2,3],[{seed:0,selected:true,matched:true},{seed:1,selected:false},{seed:1,selected:false},{seed:2,selected:true,matched:false},{seed:9,selected:true,matched:true}])"));
  assert.deepEqual(coverage.rows,[{seed:0,observed:1,selected:true,matched:true},{seed:1,observed:2,selected:false,matched:false},{seed:2,observed:1,selected:true,matched:false},{seed:3,observed:0,selected:false,matched:false}]);
  assert.deepEqual(coverage.unexpected,[9]);
  assert.equal(evaluate("(()=>{try{ATIMAAnalysis.campaignCoverage([1,1],[]);return false}catch{return true}})()"),true);
  const view=evaluate("campaignCoveragePanel('fixture', [b], [b], [a,b])");
  assert.ok(view.textContent.includes("cannot prove completeness"));
  const field=view.querySelector("input");field.value="0,1,2";
  view.querySelector("button").dispatch("click");
  assert.ok(view.textContent.includes("2 planned seeds not observed"));
});
check("variability bands are optional and do not bridge gaps in validation history",()=>{
  context.bandA=structuredClone(context.a);context.bandB=structuredClone(context.b);
  context.bandA.history=[{round:1,macro_f1:.3},{round:2,macro_f1:.4},{round:4,macro_f1:.5}];
  context.bandB.history=[{round:1,macro_f1:.7},{round:2,macro_f1:.8},{round:4,macro_f1:.9}];
  const curve=evaluate("seedCurve([bandA,bandB])");
  assert.equal(curve.querySelectorAll("polygon").length,1);
  assert.ok(curve.textContent.includes("not a confidence interval"));
  const toggle=curve.querySelector("input");toggle.checked=false;toggle.dispatch("change");
  assert.equal(curve.querySelectorAll("polygon").length,0);
  assert.equal(curve.querySelectorAll("polyline").length,2);
});
check("sensitivity uses common matched seeds rather than unrelated cohort means",()=>{
  context.sweepA=structuredClone(context.lcg0);
  context.sweepB=structuredClone(context.lcg0);
  context.sweepA.id="SweepA";context.sweepB.id="SweepB";
  context.sweepA.seed_condition={key:"level-a"};
  context.sweepB.seed_condition={key:"level-b"};
  context.sweepA.sensitivity_conditions=[{axis:"attack_params.factor",key:"family",value:1}];
  context.sweepB.sensitivity_conditions=[{axis:"attack_params.factor",key:"family",value:2}];
  context.sweepB.metrics.test.macro_f1=.2;
  const result=plain(evaluate("(()=>{const values=[sweepA,sweepB,clean0];const families=sensitivityFamilies(values);const summary=sensitivitySummary(families[0][1],values,r=>testMetrics(r).macro_f1);return {count:families.length,common:summary.common,means:summary.rows.map(r=>r.stats.attack.mean)}})()"));
  assert.equal(result.count,1);assert.deepEqual(result.common,[0]);assert.deepEqual(result.means,[.4,.2]);
  context.sweepB.baseline_id="missing";
  assert.deepEqual(plain(evaluate("sensitivitySummary(sensitivityFamilies([sweepA,sweepB,clean0])[0][1],[sweepA,sweepB,clean0],r=>testMetrics(r).macro_f1).common")),[]);
});
check("cohort CSV protects text cells and requires audited confusion axes",()=>{
  const csv=evaluate("ATIMAAnalysis.csv([['=2+2','a,b',-2,null]])");
  assert.equal(csv, "\"'=2+2\",\"a,b\",\"-2\",\"\"\r\n");
  context.noAudit=structuredClone(context.a);context.noAudit.classes=[];
  assert.equal(evaluate("validMatrix(noAudit)"),false);
  const rows=plain(evaluate("cohortReportRows([lcg0],[lcg0,clean0])"));
  assert.equal(rows[0][9],"Matched clean mean");
  assert.ok(!JSON.stringify(rows).includes("CleanSeed0"));
});
for(const name of ["recovery-study.js","web-report.js"])vm.runInContext(fs.readFileSync(path.join(base,name),"utf8"),context);
check("confusion-matrix gradients use readable theme-aware red and yellow palettes",()=>{
  const light=plain(evaluate("WebReport.matrixColors(.3364,false)")),dark=plain(evaluate("WebReport.matrixColors(.3364,true)"));
  const high=plain(evaluate("WebReport.matrixColors(1,false)"));
  assert.notEqual(light.bg,dark.bg);assert.notEqual(light.bg,high.bg);
  assert.match(light.bg,/255,224,112/);assert.match(high.bg,/184,29,25/);
  assert.equal(plain(evaluate("WebReport.matrixColors(0,true)")).bg,"rgb(35,27,30)");
  assert.equal(plain(evaluate("WebReport.matrixColors(0,false)")).fg,"#17202a");
  assert.equal(high.fg,"#ffffff");
});
check("matrix analysis exposes single-run and compatible A/B chart exports",()=>{
  const view=evaluate("matrixAnalysis(a,b,true)"),panels=view.querySelectorAll(".report-panel");
  assert.equal(panels.length,2);
  assert.ok(panels[0].textContent.includes("Single experiment · Baseline_MLP"));
  assert.ok(panels[1].textContent.includes("A/B comparison · Baseline_MLP / LabelFlip_MLP"));
  const single=evaluate("matrixAnalysis(a,null,false)");assert.equal(single.querySelectorAll(".report-panel").length,1);
  const pair=plain(evaluate("WebReport.study([b],[a])"));assert.equal(pair.paired,true);assert.equal(pair.pages[0].lines[0].label,"No Attack");
});
check("resolved paired rounds match an implicit cap but reject contradictory evidence",()=>{
  const key=n=>({seed_condition:{key:JSON.stringify({config:{paired_rounds:n},round:50})}});
  const protocol=evaluate("RecoveryStudy.protocol");
  assert.equal(protocol(key(0)),protocol(key(50)));
  assert.equal(protocol(key(49)),null);
});
check("report separates misses, false alarms and wrong subtypes, including reordered benign",()=>{
  const row={samples:20,per_class:{dos:{support:10},benign:{support:6},scan:{support:4}},
    confusion_matrix:[[5,2,3],[1,4,1],[1,0,3]]};
  const r={...run("test"),classes:["dos","benign","scan"],metrics:{test:row},history:[{...row,round:2}]};
  const report=evaluate("WebReport.study")([r]),get=k=>report.pages.find(p=>p.key===k).lines[0].test;
  assert.ok(Math.abs(get("miss")-2/14)<1e-10);
  assert.ok(Math.abs(get("type")-4/14)<1e-10);
  assert.ok(Math.abs(get("alarm")-2/6)<1e-10);
  assert.equal(report.matrices(2)[0].cells[0][2],.3);
  assert.equal(report.matrices(1).length,0);
  row.samples=21;
  assert.equal(report.matrices(0).length,0);
});
check("report weights seeds equally, keeps missing rounds and empty rows unavailable",()=>{
  const r=run("a"),b=run("b");
  b.config.seed=2;b.metrics.test.confusion_matrix=[[1,0],[0,0]];
  b.metrics.test.samples=1;b.metrics.test.per_class.benign.support=1;b.metrics.test.per_class.dos.support=0;
  b.history.shift();
  const s=evaluate("WebReport.study")([r,b]);
  assert.equal(s.pages.find(p=>p.key==="macro_f1").lines[0].points[0][1],null);
  assert.ok(Math.abs(s.matrices(0)[0].cells[0][0]-5/6)<1e-10);
  assert.equal(s.matrices(0)[0].cells[1][1],null);
  assert.ok(!s.pages.some(p=>p.key==="type"));
});
console.log(checks+" functional Results checks passed.");

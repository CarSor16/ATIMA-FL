"use strict";

// Browser prechecks are not a substitute for the Runtime's plugin hooks.
const ATIMAWebDesigner=(()=>{
  const {defaults,catalog}=ATIMA_WEB_CATALOG;
  const kinds=[["dataset","dataset"],["partition","partition"],["model","model"],["attack","attack"],["aggregator","aggregation"],["optimizer","optimizer"],["loss","loss"],["metrics","metrics"]];
  const clone=v=>JSON.parse(JSON.stringify(v));
  const finite=v=>typeof v==="number"&&Number.isFinite(v);
  const obj=v=>v!==null&&typeof v==="object"&&!Array.isArray(v);
  function component(kind,id){const entry=catalog[kind].find(x=>x.id===id);if(!entry)throw Error("Unknown "+kind+": "+id);return entry;}
  function validateValue(spec,value,label){
    const valid={integer:Number.isSafeInteger(value),number:finite(value),boolean:typeof value==="boolean",string:typeof value==="string",array:Array.isArray(value),object:obj(value)}[spec.type];
    if(!valid||("minimum" in spec&&value<spec.minimum)||("maximum" in spec&&value>spec.maximum)||("choices" in spec&&!spec.choices.some(v=>JSON.stringify(v)===JSON.stringify(value))))throw Error("Invalid "+label);
    if(spec.type==="array"&&spec.items)value.forEach(v=>validateValue(spec.items,v,label));
    return value;
  }
  function params(entry,values={}){
    if(!obj(values)||Object.keys(values).some(k=>!Object.hasOwn(entry.parameters,k)))throw Error("Unknown parameters for "+entry.id);
    return Object.fromEntries(Object.entries(entry.parameters).map(([k,s])=>[k,validateValue(s,Object.hasOwn(values,k)?values[k]:clone(s.default),entry.id+"."+k)]));
  }
  function validate(c){
    if(typeof c.name!=="string"||!/^[A-Za-z0-9][A-Za-z0-9_.-]{0,95}$/.test(c.name))throw Error("Use an ASCII-safe experiment name (1–96 characters)");
    for(const [key,min,max] of [["seed",0,4294967295],["clients",1,10000],["servers",1,c.clients],["rounds",1,250],["local_epochs",1,1000],["batch_size",1,1000000],["input_dim",1,1000000],["num_classes",2,100],["attack_start",1,c.rounds],["attack_end",c.attack_start,c.rounds]]){
      if(!Number.isSafeInteger(c[key])||c[key]<min||c[key]>max)throw Error("Invalid "+key);
    }
    if(!finite(c.learning_rate)||c.learning_rate<=0)throw Error("Invalid learning rate");
    if(!Array.isArray(c.malicious_clients)||new Set(c.malicious_clients).size!==c.malicious_clients.length||c.malicious_clients.some(i=>!Number.isSafeInteger(i)||i<0||i>=c.clients)||c.attack!=="none"&&!c.malicious_clients.length)throw Error("Invalid malicious client IDs");
    if(c.attack==="none")c.malicious_clients=[];
    if(!["standard","hyperfl_plus_plus"].includes(c.training_method)||!["shared","slice"].includes(c.evaluation_scope)||c.evaluation_scope==="slice"&&c.training_method!=="hyperfl_plus_plus"||c.training_method==="hyperfl_plus_plus"&&(c.model!=="lopez_cnn"||c.local_epochs<2))throw Error("Unsupported training method / model / evaluation scope");
    for(const [kind,field] of kinds)c[field+"_params"]=params(component(kind,c[field]),c[field+"_params"]);
    if(!Array.isArray(c.defenses))throw Error("Invalid defense stages");
    c.defenses=c.defenses.map(d=>({id:d.id,params:params(component("defense",d.id),d.params)}));
    if(new Set(c.defenses.map(d=>d.id)).size!==c.defenses.length)throw Error("Duplicate defense stages");
    return c;
  }
  function list(text,parse){const parts=text.split(",").map(s=>s.trim());if(parts.some(s=>!s))throw Error("Enter nonempty comma-separated values");const values=parts.map(parse);if(new Set(values).size!==values.length)throw Error("Duplicate values");return values;}
  function seedsFromRange(first,last){
    const start=Number(first),end=Number(last),count=end-start+1;
    if(!Number.isSafeInteger(start)||!Number.isSafeInteger(end)||start<0||end>4294967295||count<1||count>50)throw Error("Choose a seed range of 1–50 consecutive non-negative integers");
    return Array.from({length:count},(_,index)=>start+index);
  }
  function axes(c){
    const out=new Map();
    if(c.attack==="none")return out;
    for(const [kind,field] of [["attack","attack"],["partition","partition"]])for(const [key,s] of Object.entries(component(kind,c[field]).parameters))if(["number","integer"].includes(s.type))out.set(field+"_params."+key,s);
    for(const field of ["model","partition"])out.set(field,{type:"string",choices:catalog[field].map(x=>x.id)});
    out.set("malicious_count",{type:"integer",minimum:1,maximum:c.clients});
    for(const field of ["attack_start","attack_end"])out.set(field,{type:"integer",minimum:1,maximum:c.rounds});
    return out;
  }
  function draft(config,mode,seedText,axis,levelText){
    const c=validate(clone(config)),base={schema_version:1,mode,config:c,seeds:[],axis:null,levels:[]};
    if(mode==="single")return {document:base,count:1};
    if(!["batch","sweep"].includes(mode))throw Error("Unknown campaign mode");
    base.seeds=list(seedText,Number);
    if(base.seeds.length>50||base.seeds.some(v=>!Number.isSafeInteger(v)||v<0||v>4294967295))throw Error("Use 1–50 nonnegative integer seeds");
    if(mode==="batch")return {document:base,count:base.seeds.length*(c.attack==="none"?1:2)};
    const spec=axes(c).get(axis);
    if(!spec)throw Error("Choose a supported sweep axis");
    base.axis=axis;base.levels=list(levelText,s=>spec.type==="string"?s:Number(s));
    if(base.levels.length<2||base.levels.length>12)throw Error("Use 2–12 distinct levels");
    for(const level of base.levels){
      validateValue(spec,level,axis);
      const candidate=clone(c);
      if(axis.includes(".")){const i=axis.indexOf(".");candidate[axis.slice(0,i)][axis.slice(i+1)]=level;}
      else if(axis==="malicious_count")candidate.malicious_clients=Array.from({length:level},(_,i)=>i);
      else if(["model","partition"].includes(axis)){candidate[axis]=level;if(level!==c[axis])candidate[axis+"_params"]={};}
      else candidate[axis]=level;
      validate(candidate);
    }
    const shared=axis.startsWith("attack_params.")||["malicious_count","attack_start","attack_end"].includes(axis);
    const count=base.seeds.length*(shared?base.levels.length+1:2*base.levels.length);
    if(count>300)throw Error("Campaign exceeds 300 profiles");
    return {document:base,count};
  }
  return Object.freeze({defaults,catalog,kinds,params,component,axes,draft,seedsFromRange});
})();
function setupWebDesigner(){
  const root=$("web-designer");if(!root)return;
  const fields=$("web-design-fields"),components=$("web-design-components"),controls=new Map(),paramsByField=new Map();
  const base=ATIMAWebDesigner.defaults;
  const field=(key,label,type,options)=>{
    const wrapper=node("label",label),input=node(options?"select":"input");
    input.id="web-design-"+key;
    if(options)for(const [value,title] of options){const option=node("option",title);option.value=value;input.append(option);}
    else input.type=type;
    input.value=String(base[key]??"");wrapper.append(input);fields.append(wrapper);controls.set(key,input);
  };
  const meanings={
    alpha:["Dirichlet concentration: lower values create more uneven class mixes across clients.","Concentrazione Dirichlet: valori più bassi producono distribuzioni di classi più diverse tra client."],
    weight_decay:["L2 regularization on model weights; 0 disables this penalty.","Regolarizzazione L2 sui pesi del modello; 0 disattiva la penalità."],
    momentum:["Fraction of the previous SGD update carried into the next step.","Quota dell’aggiornamento SGD precedente mantenuta nel passo successivo."],
    label_smoothing:["Moves part of each training target probability to the other classes.","Distribuisce parte della probabilità dell’etichetta sulle altre classi durante il training."],
    target_class:["Class index used as the attack target; meaning depends on the selected attack.","Indice della classe bersaglio; il significato preciso dipende dall’attacco."],
    relative_budget:["Maximum added update norm relative to the compromised client’s own update.","Norma massima aggiunta all’update, rapportata a quella dell’update del client compromesso."],
    relative_l2:["Random Byzantine update norm relative to the client’s original update.","Norma dell’update Byzantine casuale rispetto all’update originale del client."],
    max_examples:["Maximum number of local examples used by the attack per round.","Numero massimo di esempi locali usati dall’attacco in ogni round."],
    poison_rate:["Fraction of eligible local examples modified by the attack.","Frazione degli esempi locali idonei modificata dall’attacco."],
    remove_fraction:["Fraction of the target class removed from local training.","Frazione della classe bersaglio esclusa dal training locale."],
    source_class:["Class index whose labels are changed.","Indice della classe di partenza le cui etichette vengono modificate."],
    destination_class:["Replacement class index for changed labels.","Indice della classe assegnata al posto dell’etichetta originale."],
    factor:["Multiplier applied to the client’s model update.","Moltiplicatore applicato all’update del modello del client."],
    strength:["Magnitude multiplier used when reversing the update sign.","Moltiplicatore dell’intensità usato nell’inversione del segno dell’update."],
    count_multiplier:["Multiplier applied to the declared sample count and aggregation weight.","Moltiplicatore applicato al numero di campioni dichiarato e al peso di aggregazione."],
    lag_rounds:["Age, in rounds, of the replayed update.","Età, in round, dell’update riutilizzato."],
    backdoor_target:["Class index predicted for samples containing the trigger.","Indice della classe da predire per i campioni che contengono il trigger."],
    trigger_indices:["Feature indices modified to create the trigger.","Indici delle feature modificate per creare il trigger."],
    trigger_values:["Values written to the selected trigger features.","Valori assegnati alle feature selezionate per il trigger."],
    indices:["Feature indices affected by the selected data transformation.","Indici delle feature interessate dalla trasformazione dei dati."],
    sigma:["Standard deviation of the injected Gaussian feature noise.","Deviazione standard del rumore gaussiano aggiunto alle feature."],
    clip_min:["Lower feature-value bound after noise is applied.","Limite inferiore dei valori delle feature dopo l’aggiunta del rumore."],
    clip_max:["Upper feature-value bound after noise is applied.","Limite superiore dei valori delle feature dopo l’aggiunta del rumore."],
    clip_norm:["Maximum L2 norm allowed for each client update.","Norma L2 massima consentita per ogni update client."],
    quantile:["Quantile of observed update norms used to set the adaptive clipping bound.","Quantile delle norme osservate usato per definire il limite di clipping adattivo."],
    minimum_norm:["Lower bound for the adaptive clipping norm.","Limite inferiore della norma di clipping adattivo."],
    scale:["Multiplier applied to the coordinate-wise median absolute deviation bound.","Moltiplicatore del limite basato sulla deviazione assoluta mediana per coordinata."],
    minimum_mad:["Numerical floor for coordinate-wise median absolute deviation.","Valore minimo numerico della deviazione assoluta mediana per coordinata."],
    knowledge:["Information available to the attacker; choices define local or oracle knowledge.","Informazioni disponibili all’attaccante; le opzioni distinguono conoscenza locale e oracle."],
    ipm_epsilon:["Scale of the oracle direction used by Inner Product Manipulation.","Scala della direzione oracle usata da Inner Product Manipulation."],
    alie_z:["ALIE perturbation magnitude; −1 selects its automatic bound.","Intensità della perturbazione ALIE; −1 usa il limite automatico."],
    fang_variant:["FANG construction used for the selected robust aggregator.","Costruzione FANG usata con l’aggregatore robusto selezionato."],
    fang_b:["Expands the coordinate range used to sample a FANG update.","Espande l’intervallo per coordinata usato per campionare un update FANG."],
    byzantine_bound:["Assumed upper bound on malicious clients for the aggregation rule.","Limite assunto sul numero di client malevoli per la regola di aggregazione."],
    select:["Number of client updates retained by Multi-Krum.","Numero di update client mantenuti da Multi-Krum."],
    trim_count:["Number of extreme client values removed at each coordinate.","Numero di valori estremi rimossi per coordinata."],
    iterations:["Maximum iterations used by the numerical aggregation procedure.","Numero massimo di iterazioni della procedura numerica di aggregazione."],
    smoothing:["Small numerical stabilizer used by the geometric-median iteration.","Valore numerico di stabilizzazione usato nell’iterazione della mediana geometrica."],
    tolerance:["Convergence threshold for the iterative aggregation procedure.","Soglia di convergenza della procedura iterativa di aggregazione."],
    weighting:["Whether updates contribute uniformly or in proportion to sample count.","Stabilisce se gli update pesano uguale o in proporzione al numero di campioni."],
    hidden:["Number of units in each hidden layer of the MLP.","Numero di unità in ciascun livello nascosto della MLP."],
    task:["Dataset classification task, such as binary or multiclass.","Tipo di classificazione del dataset, ad esempio binaria o multiclasse."],
    probability_clip:["Probability floor and ceiling used for numerically stable metric calculations.","Limiti di probabilità usati per calcolare le metriche in modo stabile."],
  };
  function parameterGuide(entry){
    const it=currentLanguage==="it",summary=node("details",undefined,"parameter-guide");
    summary.append(node("summary",it?"Cosa controllano i parametri":"What the parameters control"));
    const list=node("ul");
    for(const [key,spec] of Object.entries(entry.parameters||{})){
      const meaning=meanings[key]?.[it?1:0]||spec.description|| (it?"Impostazione specifica di questo componente; vedi la descrizione sopra.":"Component-specific setting; see the description above.");
      const bounds=[(it?"predefinito ":"default ")+JSON.stringify(spec.default),spec.minimum!==undefined?(it?"min ":"min ")+spec.minimum:null,spec.maximum!==undefined?(it?"max ":"max ")+spec.maximum:null,spec.choices?(it?"scelte ":"choices ")+spec.choices.join(" / "):null].filter(Boolean).join(" · ");
      list.append(node("li",key.replaceAll("_"," ")+" — "+meaning+" ("+bounds+")"));
    }
    summary.append(list);return summary;
  }
  for(const [key,label] of [["name","Experiment name"],["seed","Single experiment seed"],["clients","Clients"],["servers","Servers"],["rounds","Rounds"],["local_epochs","Local epochs"],["batch_size","Batch size"],["learning_rate","Learning rate"],["input_dim","Input features"],["num_classes","Classes"],["attack_start","Attack start"],["attack_end","Attack end"]])field(key,label,key==="name"?"text":"number");
  field("training_method","Training method","text",[["standard","Standard"],["hyperfl_plus_plus","HyperFL++"]]);
  field("evaluation_scope","Evaluation scope","text",[["shared","Shared"],["slice","Slice"]]);
  const ids=node("input");ids.value="0";ids.id="web-design-malicious";const idLabel=node("label","Malicious client IDs (comma separated)");idLabel.append(ids);fields.append(idLabel);
  const componentLanguageRefreshers=[];
  for(const [kind,key] of ATIMAWebDesigner.kinds){
    const section=node("section",undefined,"card"),label=node("label",kind),select=node("select"),description=node("p"),textarea=node("textarea"),guide=node("div");
    textarea.rows=4;textarea.setAttribute("aria-label",kind+" parameters (JSON)");
    for(const entry of ATIMAWebDesigner.catalog[kind]){const option=node("option",entry.title+" · "+entry.id);option.value=entry.id;select.append(option);}
    select.value=base[key];label.append(select);
    function renderHelp(){
      const entry=ATIMAWebDesigner.component(kind,select.value),help=entry.help?.[currentLanguage]||entry.help?.en;
      description.textContent=(entry.translations?.[currentLanguage]?.description||entry.description)+(help?" "+(help.mechanism||"")+" "+(help.intensity||""):"");
      guide.replaceChildren(parameterGuide(entry));
    }
    function refresh(){renderHelp();textarea.value=JSON.stringify(ATIMAWebDesigner.params(ATIMAWebDesigner.component(kind,select.value)),null,2);}
    componentLanguageRefreshers.push(renderHelp);
    select.addEventListener("change",refresh);refresh();
    section.append(label,description,textarea,guide);components.append(section);controls.set(key,select);paramsByField.set(key,textarea);
  }
  $("web-language")?.addEventListener("change",()=>componentLanguageRefreshers.forEach(refresh=>refresh()));
  const mode=$("web-design-mode"),singleSeed=$("web-design-seed").closest("label"),seedRange=$("web-design-seed-range"),seedStart=$("web-design-seed-start"),seedEnd=$("web-design-seed-end"),seedSummary=$("web-design-seed-summary");
  let seedCount=10;
  function updateSeedRange(changed){
    singleSeed.classList.toggle("hidden",mode.value!=="single");
    seedRange.classList.toggle("hidden",mode.value==="single");
    const start=Number(seedStart.value),end=Number(seedEnd.value);
    if(changed==="start"&&Number.isSafeInteger(start)&&start>=0){
      const last=Math.min(4294967295,start+seedCount-1);seedEnd.value=String(last);seedCount=last-start+1;
    }else if(changed==="end"&&Number.isSafeInteger(start)&&Number.isSafeInteger(end)&&end>=start&&end-start<50)seedCount=end-start+1;
    seedStart.max=String(4294967295-seedCount+1);
    try{
      const seeds=ATIMAWebDesigner.seedsFromRange(seedStart.value,seedEnd.value);
      seedSummary.textContent=(currentLanguage==="it"?"Seed ":"Seeds ")+seeds[0]+"–"+seeds.at(-1)+" · "+seeds.length+(currentLanguage==="it"?" totali":" total");
      return seeds.join(",");
    }catch(error){seedSummary.textContent=error.message;return null;}
  }
  seedStart.addEventListener("input",()=>updateSeedRange("start"));
  seedEnd.addEventListener("input",()=>updateSeedRange("end"));
  mode.addEventListener("change",()=>updateSeedRange());updateSeedRange();
  function configuration(){
    const c=JSON.parse(JSON.stringify(base));
    for(const [key,input] of controls)c[key]=typeof base[key]==="number"?Number(input.value):input.value;
    for(const [key,input] of paramsByField)c[key+"_params"]=JSON.parse(input.value);
    c.malicious_clients=c.attack==="none"?[]:ids.value.split(",").map(s=>s.trim()).map(s=>s?Number(s):NaN);
    c.defenses=JSON.parse($("web-design-defenses").value);
    return c;
  }
  function refreshAxes(){
    const select=$("web-design-axis"),previous=select.value;select.replaceChildren();
    for(const [key,spec] of ATIMAWebDesigner.axes(configuration())){const option=node("option",key+(spec.choices?" · "+spec.choices.join(", "):""));option.value=key;select.append(option);}
    if([...select.options].some(x=>x.value===previous))select.value=previous;
  }
  $("web-design-axes").addEventListener("click",()=>{try{refreshAxes();$("web-design-status").textContent="Sweep axes updated.";}catch(e){$("web-design-status").textContent=e.message;}});
  $("web-design-download").addEventListener("click",()=>{
    const status=$("web-design-status");
    try{
      const seedText=updateSeedRange();if(seedText===null&&mode.value!=="single")throw Error(seedSummary.textContent);
      const result=ATIMAWebDesigner.draft(configuration(),mode.value,seedText||"",$("web-design-axis").value,$("web-design-levels").value);
      const blob=new Blob([JSON.stringify(result.document,null,2)],{type:"application/json"}),url=URL.createObjectURL(blob),link=node("a");link.href=url;link.download="atima-web-draft.json";document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(url),1000);
      status.textContent=result.count+" planned profiles. Draft downloaded; run the local web-plan command for authoritative validation. No jobs submitted.";
    }catch(error){status.textContent=error.message;}
  });
  refreshAxes();
  setupVisuals();
  function setupVisuals(){
    const topo=$("web-design-topology"),timeline=$("web-design-timeline"),badge=$("web-topo-badge"),winTitle=$("web-design-window-title");
    if(!topo||!timeline)return;
    const TAU=Math.PI*2;
    const idsInput=$("web-design-malicious");
    const sliderMap=[["clients","web-slider-clients","web-out-clients"],["rounds","web-slider-rounds","web-out-rounds"],["attack_start","web-slider-start","web-out-start"],["attack_end","web-slider-end","web-out-end"]];
    const malSlider=$("web-slider-malicious"),malOut=$("web-out-malicious");
    function paint(input){const min=Number(input.min),max=Number(input.max),v=Number(input.value);input.style.setProperty("--pct",(max>min?((v-min)/(max-min))*100:0).toFixed(1)+"%");}
    function setOut(el,v){const t=String(v);if(el.textContent!==t){el.textContent=t;el.classList.remove("bump");void el.offsetWidth;el.classList.add("bump");}}
    function num(key,fallback){const raw=controls.get(key).value;if(raw==="")return fallback;const v=Number(raw);return Number.isFinite(v)?Math.round(v):fallback;}
    function maliciousIds(){return (idsInput.value||"").split(",").map(s=>s.trim()).filter(Boolean).map(Number).filter(n=>Number.isInteger(n)&&n>=0);}
    function renderTopology(total,malIds,rounds){
      const shown=Math.min(total,24),cx=280,cy=170,R=118;
      const r=shown<=6?12:shown<=10?10:shown<=16?8.5:7;
      const malSet=new Set(malIds.filter(i=>i<total));
      const links=[],nodes=[];
      for(let i=0;i<shown;i++){
        const a=-Math.PI/2+(i*TAU)/shown,x=cx+R*Math.cos(a),y=cy+R*Math.sin(a),bad=malSet.has(i);
        const col=bad?"#ff5f6d":(i%3===0?"#8c82ff":"#4fe0c8");
        links.push(`<path class="link${bad?" link-bad":""}" d="M${x.toFixed(1)} ${y.toFixed(1)} L${cx} ${cy}" stroke="${col}" stroke-dasharray="3 5"/>`);
        nodes.push(`<g class="${bad?"pulse":""}"><circle cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${(r+5).toFixed(1)}" fill="${bad?"rgba(255,95,109,.16)":"transparent"}"/><circle class="node${bad?" node-bad":""}" cx="${x.toFixed(1)}" cy="${y.toFixed(1)}" r="${r}" fill="${bad?"#2a0f18":"#0b0e1f"}" stroke="${col}"/><text x="${x.toFixed(1)}" y="${(y+3.2).toFixed(1)}" text-anchor="middle" style="font-size:${Math.max(7,r*0.95).toFixed(1)}px;fill:${bad?"#ffd6d9":"#e9ecff"};font-weight:700">${i}</text></g>`);
      }
      const malCount=malSet.size;
      topo.innerHTML=`<svg viewBox="0 0 560 340" role="img" aria-label="Circular topology: ${total} clients evenly spaced around Aggregator 0, ${malCount} malicious">
        <defs><radialGradient id="g-topo-glow" cx="50%" cy="50%" r="50%"><stop offset="0" stop-color="#8c82ff" stop-opacity=".45"/><stop offset="1" stop-color="#8c82ff" stop-opacity="0"/></radialGradient><linearGradient id="g-topo-core" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#8b80ff"/><stop offset=".55" stop-color="#5848dd"/><stop offset="1" stop-color="#2c2b7f"/></linearGradient></defs>
        <circle cx="${cx}" cy="${cy}" r="${R}" fill="none" stroke="rgba(160,170,255,.16)" stroke-dasharray="2 7"/>
        <circle cx="${cx}" cy="${cy}" r="78" fill="url(#g-topo-glow)"/>
        ${links.join("")}${nodes.join("")}
        <g transform="translate(${cx} ${cy})"><circle class="ring" r="46" fill="none" stroke="rgba(79,224,200,.4)" stroke-dasharray="4 9"/><circle class="ring-rev" r="58" fill="none" stroke="rgba(140,130,255,.35)" stroke-dasharray="2 7"/><path d="M0 -30 L26 -15 L26 15 L0 30 L-26 15 L-26 -15 Z" fill="url(#g-topo-core)" stroke="rgba(226,222,255,.9)" stroke-width="1.4"/><path d="M0 -19 L16 -10 L16 10 L0 19 L-16 10 L-16 -10 Z" fill="none" stroke="rgba(226,222,255,.35)"/><path d="M-10 -5 L0 1 L10 -5 M-10 2 L0 8 L10 2" fill="none" stroke="#f4f6ff" stroke-width="1.6" stroke-linecap="round" stroke-linejoin="round"/></g>
        <text x="${cx}" y="${cy+74}" text-anchor="middle" style="fill:#4fe0c8;font-weight:700">ROUND ${String(rounds).padStart(3,"0")}</text>
      </svg>`;
      if(badge)badge.textContent=malCount+" malicious";
    }
    function renderTimeline(rounds,start,end){
      const x0=24,x1=496,w=x1-x0,X=r=>rounds<=1?x0:x0+((r-1)/(rounds-1))*w,xs=X(start),xe=X(end);
      const ticks=[...new Set([1,Math.round(1+(rounds-1)*0.25),Math.round(1+(rounds-1)*0.5),Math.round(1+(rounds-1)*0.75),rounds])];
      const tickMarks=ticks.map(r=>`<line x1="${X(r).toFixed(1)}" y1="58" x2="${X(r).toFixed(1)}" y2="66" stroke="rgba(160,170,255,.35)"/>`+(r===start||r===end?"":`<text x="${X(r).toFixed(1)}" y="82" text-anchor="middle">${r}</text>`)).join("");
      const winW=Math.max(8,xe-xs);
      timeline.innerHTML=`<svg class="timeline" viewBox="0 0 520 104" role="img" aria-label="Attack window timeline: active from round ${start} to round ${end} of ${rounds}">
        <defs><linearGradient id="g-window" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#ff9a6c"/><stop offset="1" stop-color="#d95b2e"/></linearGradient></defs>
        <rect x="${x0}" y="28" width="${w}" height="22" rx="8" fill="rgba(140,130,255,.12)" stroke="rgba(160,170,255,.22)"/>
        <rect x="${xs.toFixed(1)}" y="28" width="${winW.toFixed(1)}" height="22" rx="8" fill="url(#g-window)"/>
        ${tickMarks}
        <text x="${xs.toFixed(1)}" y="82" text-anchor="middle" style="fill:#ff9a6c;font-weight:700">${start}</text><text x="${xe.toFixed(1)}" y="82" text-anchor="middle" style="fill:#ff9a6c;font-weight:700">${end}</text>
        <text x="${x0}" y="16">Clean rounds</text><text x="${((xs+xe)/2).toFixed(1)}" y="16" text-anchor="middle" style="fill:#ff9a6c;font-weight:700">Attack active</text><text x="${x1}" y="16" text-anchor="end">Final round</text>
      </svg>`;
      if(winTitle)winTitle.textContent="Rounds "+start+" to "+end;
    }
    function syncVisuals(){
      const total=Math.max(1,Math.min(10000,num("clients",10)));
      const rounds=Math.max(1,Math.min(250,num("rounds",50)));
      const start=Math.max(1,Math.min(rounds,num("attack_start",1)));
      const end=Math.max(start,Math.min(rounds,num("attack_end",rounds)));
      const startRaw=controls.get("attack_start").value,endRaw=controls.get("attack_end").value;
      if(startRaw!==""&&Number(startRaw)!==start)controls.get("attack_start").value=String(start);
      if(endRaw!==""&&Number(endRaw)!==end)controls.get("attack_end").value=String(end);
      const malIds=maliciousIds(),malCount=Math.min(total,new Set(malIds.filter(i=>i<total)).size);
      for(const [key,sliderId,outId] of sliderMap){
        const slider=$(sliderId),out=$(outId),value=key==="clients"?total:key==="rounds"?rounds:key==="attack_start"?start:end;
        if(key==="rounds")slider.max="250";
        if(key==="attack_start")slider.max=String(rounds);
        if(key==="attack_end"){slider.min=String(start);slider.max=String(rounds);}
        slider.value=String(Math.min(Number(slider.max),Math.max(Number(slider.min),value)));
        paint(slider);setOut(out,value);
      }
      malSlider.max=String(Math.min(100,total));malSlider.value=String(Math.min(Number(malSlider.max),malCount));paint(malSlider);setOut(malOut,malCount);
      renderTopology(total,malIds,rounds);
      renderTimeline(rounds,start,end);
    }
    for(const [key,sliderId] of sliderMap){
      const slider=$(sliderId),input=controls.get(key);
      slider.addEventListener("input",()=>{input.value=slider.value;syncVisuals();});
      input.addEventListener("input",syncVisuals);
    }
    malSlider.addEventListener("input",()=>{const n=Number(malSlider.value);idsInput.value=Array.from({length:n},(_,i)=>i).join(",");syncVisuals();});
    idsInput.addEventListener("input",syncVisuals);
    syncVisuals();
  }
}

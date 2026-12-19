"use strict";

const ResearchExplorer=(()=>{
  const R=RecoveryStudy;
  const t=(en,it)=>currentLanguage==="it"?it:en;
  const fmt=(n,d=2)=>Number.isFinite(n)?n.toLocaleString(currentLanguage,{minimumFractionDigits:d,maximumFractionDigits:d}):"—";
  const signed=n=>Number.isFinite(n)?(n>0?"+":"")+fmt(n):"—";
  const pct=n=>Number.isFinite(n)?fmt(n)+"%":"—";
  const line=(s,cls="rx-note")=>node("p",s,cls);
  const title=s=>node("h3",s);
  const device=c=>[c.aggregation,JSON.stringify(c.aggregation_params),...(Array.isArray(c.defenses)?c.defenses:[]).map(d=>typeof d==="string"?d:JSON.stringify(d))].filter(v=>v&&v!=="{}").join(" · ");
  const metric=k=>({miss:t("Missed intrusions","Intrusioni mancate"),type:t("Wrong type","Tipo errato"),f1:t("Macro-F1 drop","Calo Macro-F1"),alarm:t("False alarms","Falsi allarmi")})[k];
  const direction=k=>k==="f1"?t("No Attack − attack, percentage points","No Attack − attacco, punti percentuali"):
    k==="alarm"?t("Attack − No Attack per 100 benign samples","Attacco − No Attack ogni 100 casi benigni"):
    t("Attack − No Attack per 100 true intrusions","Attacco − No Attack ogni 100 intrusioni vere");
  const phaseName=p=>({test:t("Final test","Test finale"),post:t("After stop","Dopo lo stop"),during:t("During attack","Durante l’attacco"),before:t("Before attack","Prima dell’attacco")})[p];
  function button(label,fn,cls="secondary"){
    const b=node("button",label,cls);b.type="button";b.addEventListener("click",fn);return b;
  }
  function field(text,choices,value,fn){
    const c=choiceControl(text,choices,String(value));
    c.select.addEventListener("change",()=>fn(c.select.value));
    return c.label;
  }
  function number(text,min,max,value,fn){
    const l=node("label",text),input=node("input");
    Object.assign(input,{type:"number",min,max,step:1,value});
    input.addEventListener("change",()=>{
      if(!Number.isInteger(input.valueAsNumber)||!input.validity.valid){input.value=value;return;}
      fn(input.valueAsNumber);
    });
    l.append(input);return l;
  }
  function fold(label,...items){
    const d=node("details");d.append(node("summary",label),...items);return d;
  }
  function row(...children){const d=node("div",undefined,"rx-row");d.append(...children);return d;}
  function description(g){
    const c=g.run.config;
    return [device(c),c.attack,JSON.stringify(c.attack_params),c.malicious_clients.length+" client",g.run.group.task,c.model,g.run.group.partition_detail,
      "R"+c.rounds+" × "+c.local_epochs,g.pairs.length+"/"+g.expected+" seed",shortConditionLabel(g.key)].join("  ·  ");
  }
  function chart(series,selected,select){
    const box=node("div",undefined,"rx-chart"),svg=svgElement("svg",{viewBox:"0 0 640 248",role:"img","aria-label":t("Mean paired differences by validation round","Scarti medi appaiati per round di validazione")});
    const all=series.flatMap(s=>s.rows.map(r=>r.value)).filter(Number.isFinite);
    if(!all.length)return line(t("No complete round for this metric.","Nessun round completo per questa metrica."));
    let lo=Math.min(0,...all),hi=Math.max(0,...all);
    if(hi-lo<.1){lo-=.05;hi+=.05;}
    const ticks=series[0].rows,first=ticks[0].round,last=ticks.at(-1).round;
    const x=r=>last===first?337:58+558*(r-first)/(last-first),y=v=>202-178*(v-lo)/(hi-lo);
    const add=(tag,attrs,txt)=>svg.append(svgElement(tag,attrs,txt));
    add("rect",{x:x(selected)-9,y:14,width:18,height:196,fill:"var(--accent-soft)"});
    for(const v of new Set([hi,(hi+lo)/2,0,lo])){
      add("line",{x1:58,x2:616,y1:y(v),y2:y(v),stroke:v===0?"var(--muted)":"var(--line)"});
      if(v===0||Math.abs(y(v)-y(0))>18)add("text",{x:48,y:y(v)+5,"text-anchor":"end"},fmt(v,1));
    }
    const legend=node("div",undefined,"rx-legend");
    for(const [idx,s] of series.entries()){
      const color=idx?"var(--series-a)":"var(--series-b)";
      const tag=node("span",(idx?"■  ":"●  ")+metric(s.k)+"  "+signed(s.rows[selected-first]?.value));
      tag.style.color=color;legend.append(tag);
      for(const seg of roundSegments(s.rows.filter(r=>Number.isFinite(r.value)))){
        add("polyline",{points:seg.map(p=>x(p.round)+","+y(p.value)).join(" "),stroke:color,fill:"none","stroke-width":3,"stroke-linejoin":"round","stroke-dasharray":idx?"7 4":"none"});
        for(const p of seg)if(ticks.length<=20||p.round===selected||seg.length===1){
          const radius=p.round===selected?6:3.5;
          if(idx)add("rect",{x:x(p.round)-radius,y:y(p.value)-radius,width:2*radius,height:2*radius,fill:color});
          else add("circle",{cx:x(p.round),cy:y(p.value),r:radius,fill:color});
        }
      }
    }
    for(let i=0;i<ticks.length;i++)if(i%Math.ceil(ticks.length/7)===0||i===ticks.length-1){
      if(i!==ticks.length-1&&x(last)-x(ticks[i].round)<42)continue;
      add("text",{x:x(ticks[i].round),y:232,"text-anchor":"middle"},"R"+ticks[i].round);
    }
    svg.addEventListener("click",e=>{
      const matrix=svg.getScreenCTM();if(!matrix)return;
      const pos=new DOMPoint(e.clientX,e.clientY).matrixTransform(matrix.inverse()).x;
      select(Math.max(first,Math.min(last,first+Math.round((pos-58)*(last-first)/558))));
    });
    box.append(legend,svg);return box;
  }
  function seedBars(pairs,values){
    const block=node("div",undefined,"rx-bars"),max=Math.max(.001,...values.filter(Number.isFinite).map(Math.abs));
    pairs.forEach((p,i)=>{
      const v=values[i],track=node("span",undefined,"rx-track"),bar=node("span");
      if(Number.isFinite(v)){
        bar.style.width=50*Math.abs(v)/max+"%";
        bar.className=v<0?"rx-negative":"rx-positive";track.append(bar);
      }
      const d=node("div",undefined,"rx-bar");d.append(node("span","Seed "+p.seed),track,node("strong",signed(v)));block.append(d);
    });
    block.append(line(t("Mean","Media")+"  "+signed(R.complete(values)),"rx-mean"));
    if(values.some(v=>v>0)&&values.some(v=>v<0))block.append(line(t("Opposite signs across seeds. Inspect each pair.","Scarti di segno opposto tra i seed. Controlla le singole coppie."),"rx-callout"));
    return block;
  }
  function drawRecovery(root,s,state,redraw,exportRows){
    const {pairs,start,end,cap,windowOK}=s;
    if(!windowOK){root.append(line(t("A valid attack window is required for recovery.","Per misurare il rientro serve una finestra di attacco valida.")));return;}
    const {k,q,duration,lo,until}=state;
    if(s.b<0||pairs.some(p=>![...p.a.hist.values()].some(x=>x.matrix)||![...p.c.hist.values()].some(x=>x.matrix))){
      root.append(line(t("Detection and diagnosis require per-round matrices with audited class support and one Normal or Benign class. Recorded Macro-F1 remains available separately.","Rilevamento e diagnosi richiedono matrici per round con supporti verificabili e una classe Normal o Benign. La Macro-F1 registrata resta consultabile separatamente."),"rx-callout"));
    }
    for(const p of pairs)for(let r=1;r<=cap;r++){
      const a=p.a.hist.get(r),c=p.c.hist.get(r);
      if(!a&&!c)continue;
      exportRows.push(["round",k,p.seed,null,null,null,null,null,null,r,c?.[k],a?.[k],R.delta(a,c,k)]);
    }
    const from=state.phase==="post"?end+1:state.phase==="during"?start:1;
    const to=state.phase==="post"?until:state.phase==="during"?end:start-1;
    const phases=["before","during","post"].filter(p=>p==="before"?start>1:p==="post"?cap>end:true);
    root.append(row(field(t("Validation phase","Fase di validazione"),phases.map(p=>[p,phaseName(p)]),state.phase,v=>{state.phase=v;state.round=null;redraw();}),
      field(t("Metric","Metrica"),R.metrics.map(m=>[m,metric(m)]),k,v=>{state.k=v;redraw();})));
    const rows=R.series(pairs,k,from,to),lines=[{k,rows}];
    if(k==="type"||k==="miss"){
      const other=k==="type"?"miss":"type";lines.push({k:other,rows:R.series(pairs,other,from,to)});
    }
    const grid=node("div",undefined,"rx-grid"),plot=node("div"),side=node("div");
    const slider=node("input"),label=node("label"),output=node("output");
    Object.assign(slider,{type:"range",min:from,max:to,step:1,value:Math.max(from,Math.min(to,state.round??from)),disabled:from===to});
    label.className="rx-slider";label.append(output,slider);
    const drawing=node("div");
    function choose(r){
      state.round=r;slider.value=r;output.textContent="Round "+r+" / "+to;
      drawing.replaceChildren(chart(lines,r,choose));
      const vals=rows[r-from].values;
      side.replaceChildren(title(metric(k)+" · R"+r),seedBars(pairs,vals),
        fold(t("Paired values","Valori appaiati"),dataTable(["Seed","No Attack",t("Attack","Attacco"),"Δ"],pairs.map((p,i)=>[p.seed,pct(p.c.hist.get(r)?.[k]),pct(p.a.hist.get(r)?.[k]),signed(vals[i])]))));
    }
    slider.setAttribute("aria-label",t("Validation round","Round di validazione"));
    slider.addEventListener("input",()=>choose(+slider.value));
    plot.append(title(direction(k)),drawing,label);grid.append(plot,side);root.append(grid);choose(+slider.value);
    const complete=rows.filter(r=>Number.isFinite(r.value)).length;
    root.append(line(complete+"/"+rows.length+" "+t("rounds with all pairs. Gaps are not interpolated.","round con tutte le coppie. I dati mancanti interrompono la curva.")));
    if(complete!==rows.length&&k!=="f1")root.append(line(t("Check the validation matrices, class order, supports and Normal/Benign label. A binary task has no wrong intrusion type.","Verifica matrici di validazione, ordine delle classi, supporti ed etichetta Normal/Benign. Nel task binario non esiste la diagnosi di tipo errato."),"rx-callout"));
    if(end===cap){root.append(line(t("No observation after the attack.","Nessuna osservazione dopo lo stop.")));return;}
    root.append(title(t("Sustained recovery","Rientro stabile")),row(
      field(t("Control percentile","Percentile dei controlli"),[75,90,95].map(n=>[n,"P"+n]),q,v=>{state.q=+v;redraw();}),
      number(t("Consecutive rounds","Round consecutivi"),1,1000,duration,v=>{state.duration=v;redraw();}),
      number(t("Calibrate from","Calibra dal round"),1,end,lo,v=>{state.lo=v;redraw();}),
      number(t("Observe through","Osserva fino al round"),end+1,cap,until,v=>{state.until=v;redraw();})));
    root.append(line(t("Exploratory rule. Absolute differences between distinct No Attack seeds at each complete round","Regola esplorativa. Scarti assoluti tra seed No Attack distinti a ogni round completo")+" "+lo+"–"+end+". "+t("Linear quantile. Only deterioration above threshold breaks recovery. Missing rounds reset the streak.","Quantile lineare. Un peggioramento oltre soglia o un dato mancante interrompe la sequenza.")));
    const recap=[],detail=[];
    if(pairs.length*(pairs.length-1)/2*(end-lo+1)>500000)root.append(line(t("Over 500,000 control gaps. Reduce the calibration window or select fewer seeds.","Oltre 500.000 scarti di controllo. Riduci la finestra o seleziona meno seed."),"rx-callout"));
    for(const m of R.metrics){
      const diffs=R.calibration(pairs,m,lo,end),threshold=R.quantile(diffs,q);
      const tracks=pairs.map(p=>R.track(p,m,end+1,until,threshold,duration));
      const confirmed=tracks.filter(x=>x.confirm!==null).length;
      const ready=tracks.filter(x=>x.seen===until-end).length;
      const count=Number.isFinite(threshold)&&until-end>=duration&&ready===pairs.length?confirmed+"/"+pairs.length:"—";
      recap.push([metric(m),fmt(threshold,3),diffs?.length??"—",ready+"/"+pairs.length,count]);
      tracks.forEach((x,i)=>{
        const note=!Number.isFinite(threshold)?t("No calibration","Soglia assente"):until-end<duration?t("Too short","Finestra breve"):
          x.seen!==until-end?t("Incomplete","Incompleto"):x.confirm===null?t("Not observed","Non osservato"):x.last?t("Within threshold","Entro soglia"):t("Outside","Fuori soglia");
        if(m===k)detail.push([pairs[i].seed,x.first??"—",x.confirm??"—",x.exit??"—",x.seen+"/"+(until-end),note]);
        exportRows.push(["recovery",m,pairs[i].seed,threshold,x.first,x.confirm,x.exit,x.seen,note,null,null,null,null]);
      });
    }
    root.append(dataTable([t("Metric","Metrica"),"P"+q+" (pp)",t("Control gaps","Scarti di controllo"),t("Complete","Completi"),t("Recovered","Rientrati")],recap),
      line(t("At least two controls required. Counts need full coverage. A return can be followed by a new exit.","Servono almeno due controlli. Il conteggio richiede copertura completa. Dopo il rientro è possibile una nuova uscita.")),
      title(metric(k)+" · R"+(end+1)+"–"+until),dataTable(["Seed",t("Start","Inizio"),t("Confirmed","Conferma"),t("Next exit","Nuova uscita"),"Round",t("At end","Alla fine")],detail));
    if(pairs.length>=2){
      const sensitivity=pairs.map((p,i)=>{
        const xs=rows.map(r=>R.complete(r.values.filter((_,j)=>j!==i)));
        return [p.seed,signed(R.complete(xs)),xs.filter(Number.isFinite).length+"/"+rows.length];
      });
      root.append(fold(t("Leave one seed out · phase mean","Escludi un seed alla volta · media della fase"),line(direction(k)),dataTable([t("Excluded seed","Seed escluso"),"Δ",t("Coverage","Copertura")],sensitivity)));
    }
  }
  function patterns(root,s,state,redraw,exportRows){
    const choices=s.windowOK?["test",...(s.end<s.cap?["post"]:[]),"during",...(s.start>1?["before"]:[])]:["test"];
    const phase=state.split;
    root.append(row(field(t("Evaluation","Valutazione"),choices.map(x=>[x,phaseName(x)]),phase,v=>{state.split=v;state.page=0;redraw();}),
      field(t("Order by","Ordina per"),[["size",t("Absolute change","Scarto assoluto")],["up",t("Seeds with an increase","Seed in aumento")],["down",t("Seeds with a decrease","Seed in diminuzione")]],state.sort,v=>{state.sort=v;state.page=0;redraw();})));
    const block=s.pairs.map(p=>R.matrices(p,phase,s.start,s.end,s.cap));
    const valid=block.filter(b=>b.length).length;
    if(valid!==s.pairs.length){
      root.append(line(valid+"/"+s.pairs.length+" "+t("pairs with complete, compatible confusion matrices. Select another phase.","coppie con matrici complete e compatibili. Seleziona un’altra fase."),"rx-callout"));return;
    }
    const groupRates=key=>R.complete(s.pairs.map(p=>{
      if(phase==="test")return R.delta(p.a.test,p.c.test,key);
      const [from,to]=phase==="before"?[1,s.start-1]:phase==="during"?[s.start,s.end]:[s.end+1,s.cap];
      return R.complete(R.series([p],key,from,to).map(r=>r.value));
    }));
    root.append(title(t("Extra errors per 100 intrusions","Errori aggiuntivi ogni 100 intrusioni")),
      line(metric("miss")+"  "+signed(groupRates("miss"))+"   ·   "+metric("type")+"  "+signed(groupRates("type")),"rx-mean"),
      line(t("Attack − No Attack. Exclusions affect true rows only. Predictions retain all classes. Each round and seed has equal weight.","Attacco − No Attack. Si escludono solo le righe vere, mantenendo tutte le classi predette. Ogni round e seed ha lo stesso peso.")));
    const filter=node("div",undefined,"rx-checks");
    s.labels.forEach((name,i)=>{
      if(i===s.b)return;
      const c=checkControl(name,state.omit.has(i));c.input.addEventListener("change",()=>{
        if(c.input.checked)state.omit.add(i);else state.omit.delete(i);
        state.page=0;state.edit=true;redraw();
      });filter.append(c.label);
    });
    const details=fold(t("Exclude true classes","Escludi classi vere")+" ("+state.omit.size+")",filter);
    details.open=state.edit;details.addEventListener("toggle",()=>{if(details.isConnected)state.edit=details.open;});root.append(details);
    const list=R.transitions(s,phase,state.omit).sort((a,b)=>(state.sort==="size"?0:b[state.sort]-a[state.sort])||Math.abs(b.d)-Math.abs(a.d));
    if(!list.length){root.append(line(t("No supported off-diagonal counts.","Nessun errore fuori diagonale con supporto disponibile.")));return;}
    root.append(title(t("Confusions by true class","Confusioni per classe vera")),
      line(t("Rates use each source class as denominator. Zero-support rows are omitted. Counts include repeated observations.","Il denominatore è il supporto della classe vera. Sono escluse le righe senza supporto. I conteggi includono eventuali ripetizioni.")));
    const display=x=>s.labels[x.i]+" → "+s.labels[x.j];
    const page=list.slice(state.page*10,state.page*10+10);
    root.append(dataTable([t("True → predicted","Vera → predetta"),"No Attack",t("Attack","Attacco"),"Δ pp","↑ / ↓ / ="],page.map(x=>[display(x),pct(x.c),pct(x.a),signed(x.d),[x.up,x.down,s.pairs.length-x.up-x.down].join(" / ")])));
    const prev=button("←",()=>{state.page--;redraw();}),next=button("→",()=>{state.page++;redraw();});
    prev.disabled=!state.page;next.disabled=(state.page+1)*10>=list.length;
    prev.setAttribute("aria-label",t("Previous page","Pagina precedente"));next.setAttribute("aria-label",t("Next page","Pagina successiva"));
    if(list.length>10)root.append(row(prev,line((state.page+1)+" / "+Math.ceil(list.length/10)),next));
    const info=node("div");
    function inspect(idx){
      const {i,j}=page[idx],rows=[];
      block.forEach((rounds,index)=>{
        for(const key of ["c","a"]){
          const matrices=rounds.map(r=>r[key]),sum=f=>matrices.reduce((n,m)=>n+f(m),0);
          const precision=R.complete(matrices.map(m=>m.pred[j]?100*m.m[j][j]/m.pred[j]:null));
          const recall=R.complete(matrices.map(m=>m.support[j]?100*m.m[j][j]/m.support[j]:null));
          rows.push([s.pairs[index].seed,key==="a"?t("Attack","Attacco"):"No Attack",sum(m=>m.m[i][j])+" / "+sum(m=>m.support[i]),pct(precision),pct(recall)]);
        }
      });
      info.replaceChildren(line(t("Destination class","Classe di arrivo")+" · "+s.labels[j]),dataTable(["Seed",t("Condition","Condizione"),t("Cases / support","Casi / supporto"),t("Precision","Precisione"),"Recall"],rows));
    }
    root.append(field(t("Inspect a transition on this page","Esamina una transizione della pagina"),page.map((x,i)=>[i,display(x)]),0,inspect),info);inspect(0);
    for(const x of list)exportRows.push(["transition",phase,s.labels[x.i],s.labels[x.j],x.c,x.a,x.d,x.up,x.down]);
  }
  function defenses(root,g,groups,exportRows){
    const protocol=R.protocol(g.run,true);
    const comparable=groups.filter(x=>R.protocol(x.run,true)===protocol&&
      JSON.stringify(JSON.parse(x.run.seed_condition.key).attack_source)===JSON.stringify(JSON.parse(g.run.seed_condition.key).attack_source)&&
      JSON.stringify(JSON.parse(x.run.seed_condition.key).config.attack_params)===JSON.stringify(JSON.parse(g.run.seed_condition.key).config.attack_params)&&
      ["attack","malicious_clients","attack_start","attack_end"].every(k=>JSON.stringify(x.run.config[k])===JSON.stringify(g.run.config[k]))&&
      manualWarnings(g.run,x.run).compatible);
    const sets=comparable.map(x=>new Map(x.pairs.map(p=>[p.run.config.seed,p])));
    const seeds=g.pairs.map(p=>p.run.config.seed).filter(seed=>sets.every(m=>m.has(seed)));
    root.append(title(t("Final test · server methods","Test finale · metodi server")),
      line(t("Same scenario, partition and common seeds. Each method uses its own control. Compare No Attack columns for the clean cost.","Stesso scenario e partizione, con seed comuni. Ogni metodo usa il proprio controllo. Confronta le colonne No Attack per il costo in assenza di attacco.")));
    if(!seeds.length){root.append(line(t("No seed common to all methods.","Nessun seed in comune tra tutti i metodi.")));return;}
    const rows=comparable.map((x,i)=>{
      const pairs=seeds.map(seed=>sets[i].get(seed)),avg=fn=>R.complete(pairs.map(fn));
      const f=key=>avg(p=>Number.isFinite(p[key].metrics.test.macro_f1)?100*p[key].metrics.test.macro_f1:null);
      const c=f("clean"),a=f("run"),drop=c!==null&&a!==null?c-a:null;
      const losses=g.run.classes.map(name=>({name,loss:avg(p=>{
        const src=p.clean.metrics.test.per_class[name],dest=p.run.metrics.test.per_class[name];
        return src.support&&Number.isFinite(src.recall)&&Number.isFinite(dest.recall)?100*(src.recall-dest.recall):null;
      })})).filter(v=>v.loss!==null).sort((a,b)=>b.loss-a.loss);
      const worst=losses[0],method=device(x.run.config);
      exportRows.push(["method",method,seeds.join(" "),c,a,drop,worst?.name,worst?.loss]);
      return [method,pct(c),pct(a),signed(drop),worst?worst.name+"  "+signed(worst.loss):"—"];
    });
    root.append(line("Seed · "+seeds.join(", ")),dataTable([t("Method","Metodo"),"No Attack F1",t("Attack F1","F1 attacco"),t("Macro-F1 drop (pp)","Calo Macro-F1 (pp)"),t("Largest recall drop (pp)","Massimo calo recall (pp)")],rows));
    if(rows.length===1)root.append(line(t("Only one compatible method. Import other methods with matching experimental evidence.","Un solo metodo compatibile. Importa altri metodi con evidenze sperimentali corrispondenti.")));
  }
  function downloadNote(lines){
    const blob=new Blob([lines.join("\n")],{type:"text/markdown;charset=utf-8"});
    const link=node("a");link.href=URL.createObjectURL(blob);link.download="atima-method.md";
    document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),1000);
  }
  let previous="",active="recovery";
  function mount(values){
    const host=$("research-explorer");if(!host)return;
    host.replaceChildren();host.hidden=!values.length;
    if(!values.length){previous="";return;}
    const {out,excluded,duplicates,unmatched}=R.cohorts(values);
    const audit=t("Excluded runs","Run esclusi")+" "+excluded+" · "+t("Ambiguous replicas","Repliche ambigue")+" "+duplicates+" · "+t("Unmatched attacks","Attacchi senza controllo compatibile")+" "+unmatched;
    if(!out.length){
      host.append(title(t("No eligible pairs","Nessuna coppia idonea")),line(audit),line(t("Inspect the multi-seed panel for metadata and exclusions.","Controlla metadati ed esclusioni nel pannello multi-seed.")));return;
    }
    const nav=node("div",undefined,"rx-tabs"),content=node("div"),stats=line(""),tools=node("div",undefined,"rx-row");
    const selector=field(t("Paired experiment","Esperimento appaiato"),out.map((g,i)=>[i,description(g)]),Math.max(0,out.findIndex(g=>g.key===previous)),init);
    let g,state;
    function init(index){
      g=out[+index];previous=g.key;
      const c=g.run.config,end=c.attack_end,cap=g.run.round;
      const hasMatrices=g.pairs.some(({run,clean})=>run.history.some(r=>r.confusion_matrix)&&clean.history.some(r=>r.confusion_matrix));
      state={k:!hasMatrices?"f1":g.run.classes.length===2?"miss":"type",q:90,duration:3,lo:Math.max(1,end-9),until:cap,round:null,
        phase:end<cap?"post":"during",split:"test",sort:"size",page:0,omit:new Set(),edit:false};
      stats.textContent=g.pairs.length+"/"+g.expected+" "+t("paired seeds","seed appaiati")+" · "+new Set(g.pairs.map(p=>p.clean.id)).size+" No Attack · "+t("Attack","Attacco")+" R"+c.attack_start+"–"+end;
      draw();
    }
    const tabs=[["recovery",t("Recovery","Recupero")],["patterns",t("Class errors","Errori tra classi")],["defenses",t("Defenses","Difese")],["coverage",t("Coverage","Copertura")],["report",t("Charts & PDF","Grafici e PDF")]];
    for(const [id,label] of tabs){
      const b=button(label,()=>{active=id;draw();},"rx-tab");b.dataset.view=id;nav.append(b);
    }
    function draw(){
      const focused=document.activeElement,controls="input, select, button";
      const index=Array.from(content.querySelectorAll(controls)).indexOf(focused);
      for(const b of nav.children)b.setAttribute("aria-pressed",String(b.dataset.view===active));
      content.replaceChildren();tools.replaceChildren();
      if(active==="report"){
        WebReport.mount(content,g.pairs.map(p=>p.run),g.pairs.map(p=>p.clean));
        return;
      }
      const s=R.prepare(g,active==="patterns"?state.omit:new Set()),rows=[];
      if(active==="recovery")drawRecovery(content,s,state,draw,rows);
      if(active==="patterns")patterns(content,s,state,draw,rows);
      if(active==="defenses")defenses(content,g,out,rows);
      if(active==="coverage"){
        content.append(title(t("Pair coverage","Copertura delle coppie")),line(audit),
          line(t("Folder-wide exclusions. One pair per distinct seed in the selected condition. Controls can be reused across conditions.","Esclusioni sull’intera cartella. Una coppia per seed distinto nella condizione selezionata. I controlli possono essere riutilizzati fra condizioni.")));
        content.append(dataTable(["Seed",t("Attack rounds","Round attacco"),"Round No Attack",t("Paired matrices","Matrici appaiate")],s.pairs.map(p=>{
          const count=Array.from(p.a.hist).filter(([r,v])=>v.matrix&&p.c.hist.get(r)?.matrix&&JSON.stringify(v.matrix.support)===JSON.stringify(p.c.hist.get(r).matrix.support)).length;
          rows.push(["coverage",p.seed,p.a.hist.size,p.c.hist.size,count,s.cap]);
          return [p.seed,p.a.hist.size,p.c.hist.size,count+" / "+s.cap];
        })));
      }
      const cols={recovery:["kind","metric","seed","threshold_pp","first","confirmed","exit","observations","status","round","control_pct","attack_pct","deterioration_pp"],
        patterns:["kind","phase","true","predicted","control_pct","attack_pct","delta_pp","increased","decreased"],
        defenses:["kind","method","seeds","control_pct","attack_pct","drop_pp","class","recall_drop_pp"],
        coverage:["kind","seed","attack_rounds","control_rounds","matrix_pairs","round_cap"]};
      if(rows.length)tools.append(button(t("Export CSV","Esporta CSV"),()=>downloadResearchCSV([cols[active],...rows],"atima-"+active+".csv")));
      tools.append(button(t("Method note","Nota metodologica"),()=>{
        const note=["# ATIMA-FL · "+tabs.find(x=>x[0]===active)[1],"","    "+description(g).replace(/[\r\n]/g," "),"",stats.textContent,audit,
          "Seed · "+s.pairs.map(p=>p.seed).join(", "),"",...Array.from(content.querySelectorAll("p,h3")).map(n=>n.textContent.replace(/[\r\n]/g," "))];
        if(active==="recovery"&&s.windowOK)note.push("P"+state.q+" · R"+state.lo+"–"+s.end+" · "+state.duration+" "+t("consecutive rounds","round consecutivi")+" · R"+(s.end+1)+"–"+state.until,phaseName(state.phase)+" · "+metric(state.k));
        if(active==="patterns")note.push(phaseName(state.split),"    "+JSON.stringify([...state.omit].map(i=>s.labels[i])));
        note.push("",t("Descriptive analysis. Positive differences indicate deterioration in recovery metrics. Test and validation are separate.","Analisi descrittiva. Scarti positivi indicano peggioramento nelle metriche di recupero. Test e validazione sono separati."));
        for(const table of content.querySelectorAll("table")){
          const tableRows=Array.from(table.rows,r=>Array.from(r.cells,c=>c.textContent.replace(/[|\\<>\r\n]/g," ")));
          if(!tableRows.length)continue;
          tableRows.splice(1,0,tableRows[0].map(()=>"---"));
          note.push("",...tableRows.map(r=>"| "+r.join(" | ")+" |"));
        }
        downloadNote(note);
      }));
      if(index>=0)content.querySelectorAll(controls)[index]?.focus({preventScroll:true});
    }
    host.append(selector,stats,nav,content,tools);init(selector.querySelector("select").value);
  }
  return {mount};
})();

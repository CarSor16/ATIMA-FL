"use strict";

// Web Studio only. All plots use local summaries, including the PDF preview.
const WebReport = (() => {
  const R=RecoveryStudy, finite=Number.isFinite;
  const t=(en,it)=>currentLanguage==="it"?it:en;
  const fmt=(n,d=2)=>n.toLocaleString(currentLanguage,{maximumFractionDigits:d,minimumFractionDigits:d});
  const percent=v=>!finite(v)?"—":v===0?"0%":v===1?"100%":v<.001?"<"+fmt(.1,1)+"%":v>.999?">"+fmt(99.9,1)+"%":fmt(100*v,1)+"%";
  const ink="#142e49",muted="#425c74",blue="#1364b5",red="#bc4c2b";
  function matrixColors(v,dark=document.documentElement.dataset.theme==="dark"){
    const p=Math.sqrt(Math.min(1,Math.max(0,v))),middle=.58;
    const low=dark?[35,27,30]:[255,248,232],yellow=dark?[255,204,74]:[255,224,112],high=dark?[198,40,36]:[184,29,25];
    const from=p<middle?low:yellow,to=p<middle?yellow:high,part=p<middle?p/middle:(p-middle)/(1-middle);
    const [r,g,b]=from.map((value,i)=>Math.round(value+(to[i]-value)*part));
    const luminance=(r*299+g*587+b*114)/1000;
    return {bg:"rgb("+[r,g,b]+")",fg:luminance>145?"#17202a":"#ffffff"};
  }
  function refresh(){for(const canvas of document.querySelectorAll(".report-preview canvas"))canvas.atimaRefresh?.();}
  function metrics(n){
    return [
      ["macro_f1","Macro-F1"],["accuracy",t("Accuracy","Accuratezza")],
      ["balanced_accuracy",t("Balanced accuracy","Accuratezza bilanciata")],
      ["macro_precision",t("Macro precision","Precisione macro")],
      ["weighted_f1",t("Weighted F1","F1 ponderata")],["mcc","MCC"],["loss","Loss"],
      ["miss",t("Missed intrusions · evasion rate","Intrusioni mancate · evasion rate")],
      ["alarm",t("False alarms","Falsi allarmi")],
      n===2?["alert",t("Alert precision","Precisione degli allarmi")]:["type",t("Wrong intrusion type","Tipo di intrusione errato")]
    ];
  }
  function values(row,labels){
    if(!row)return {};
    const b=R.benignIndex(labels),e=labels.length>=2?R.evidence(row,labels):null;
    const rates=R.rates(e,b,new Set());
    const out={};
    for(const [k] of RESULT_METRICS)if(finite(row[k]))out[k]=row[k];
    if(e){
      out.macro_precision=R.mean(e.pred.map((n,i)=>n?e.m[i][i]/n:0));
      for(const k of ["miss","alarm","type"])if(finite(rates[k]))out[k]=rates[k]/100;
      if(b>=0&&labels.length===2&&e.pred[1-b]>0)out.alert=e.m[1-b][1-b]/e.pred[1-b];
    }
    return out;
  }
  function name(c){
    return ({none:"No Attack",local_class_gradient:"LCG",model_replacement:"ModelReplacement",
      update_scaling:"UpdateScaling",poisoned_fl:"PoisonedFL",free_rider:"FreeRider",
      class_withholding:"ClassWithholding",sample_weight_hijack:"SampleWeightHijack",stale_replay:"StaleReplay"})[c.attack]||short(c.attack);
  }
  function short(value){
    return typeof value==="string"&&/^[\p{L}\d._ -]{1,60}$/u.test(value)?value.replaceAll("_"," "):"—";
  }
  function study(runs,controls=[]){
    const first=runs[0],labels=first.classes||[],cfg=first.config;
    const groups=controls.length?[controls,runs]:[runs];
    const series=groups.map((group,index)=>{
      const rows=group.map(run=>({
        hist:new Map((run.history||[]).map(row=>[row.round,{raw:row,data:values(row,labels)}])),
        test:values(run.metrics?.test,labels)
      }));
      const attackPair=controls.length&&controls[0].config.attack!=="none";
      return {group,rows,label:(attackPair?(index===0?"A · ":"B · "):"")+name(group[0].config),color:controls.length?(index===0?blue:red):group[0].config.attack==="none"?blue:red};
    });
    const rounds=[...new Set(series.flatMap(s=>s.rows.flatMap(row=>[...row.hist.keys()])))].sort((a,b)=>a-b);
    const cap=Math.max(1,rounds.at(-1)||0,Number.isInteger(first.round)&&first.round<=1000?first.round:0);
    const pages=[];
    for(const [key,title] of metrics(labels.length)){
      const sample=(s,r)=>R.complete(s.rows.map(row=>r?row.hist.get(r)?.data[key]:row.test[key]));
      const lines=series.map(s=>({...s,test:sample(s),points:rounds.map(r=>[r,sample(s,r)])}));
      if(lines.some(l=>finite(l.test)||l.points.some(([,v])=>finite(v))))pages.push({key,title,lines});
    }
    // Normalize within each seed. A missing row stays missing rather than changing the cohort.
    function matrices(round){
      const result=[];
      if(labels.length<2)return result;
      for(const [index,s] of series.entries()){
        const es=s.group.map((run,i)=>R.evidence(round?s.rows[i].hist.get(round)?.raw:run.metrics?.test,labels));
        if(es.some(e=>!e))continue;
        const cells=ATIMAAnalysis.meanMatrices(es.map(e=>e.m)).map(row=>row.map(v=>v.n===runs.length?v.mean:null));
        const support=labels.map((_,i)=>es.every(e=>e.support[i]===es[0].support[i])?es[0].support[i]:null);
        result.push({key:"matrix-"+index,title:t("Confusion matrix","Matrice di confusione")+" · "+s.label,
          cells,support,round,config:s.group[0].config});
      }
      return result;
    }
    return {labels,cfg,cap,rounds,pages,matrices,seeds:[...new Set(groups.flatMap(group=>group.map(r=>r.config.seed)))],paired:controls.length>0};
  }

  function metadata(s,c){
    const dist=c.partition==="dirichlet"?"non-IID (α "+(c.partition_params?.alpha??"?")+")":c.partition==="iid"?"IID":short(c.partition);
    const methods=[c.aggregation==="fedavg"?"FedAvg":short(c.aggregation),
      ...(Array.isArray(c.defenses)?c.defenses:[]).map(d=>short(d?.id||d))];
    const dataset=String(c.dataset).startsWith("edge_iiot")?"Edge-IIoT":short(c.dataset);
    const part=[dataset,s.labels.length?s.labels.length+t(" classes"," classi"):null,dist,
      c.model==="lopez_cnn"?"LopezCNN":short(c.model),c.training_method==="hyperfl_plus_plus"?"HyperFL++":null,...methods];
    const seed=s.seeds.length>1?s.seeds.length+t(" seeds"," seed")+(s.seeds.length<=10?" ("+s.seeds.join(", ")+")":""):"Seed "+(s.seeds[0]??"—");
    const detail=[name(c),seed,s.cap+" round × "+(c.local_epochs??"?")+t(" local epochs"," epoche locali")];
    if(c.attack==="none")detail.push((c.clients??"?")+" client");
    else{
      detail.push((c.malicious_clients?.length??"?")+"/"+(c.clients??"?")+t(" malicious clients"," client malevoli"));
      if(Number.isInteger(c.attack_start)&&Number.isInteger(c.attack_end))detail.push("R"+c.attack_start+"–"+c.attack_end);
      const params=c.attack_params||{};
      if(finite(params.relative_budget))detail.push(t("Intensity ","Intensità ")+fmt(params.relative_budget));
      if(finite(params.factor))detail.push(t("Factor ","Fattore ")+fmt(params.factor));
      if(Number.isInteger(params.target_class))detail.push("Target "+params.target_class);
    }
    return [part.filter(Boolean).join("   ·   "),detail.join("   ·   ")];
  }
  // One drawing for preview and export. Print at about 300 dpi on A4 landscape.
  function draw(canvas,s,page,scale,dark=false){
    const W=1200,H=849;
    canvas.width=W*scale;canvas.height=H*scale;
    const ctx=canvas.getContext("2d",{alpha:false});
    ctx.scale(scale,scale);
    function rect(x,y,w,h,color){ctx.fillStyle=color;ctx.fillRect(x,y,w,h);}
    function text(value,x,y,size,color=ink,weight=400,align="left",max=W-x-34){
      ctx.fillStyle=color;ctx.font=weight+" "+size+"px Arial, sans-serif";
      ctx.textAlign=align;ctx.textBaseline="middle";
      ctx.fillText(String(value),x,y,max);
    }
    const c=page.config||s.cfg,meta=metadata(s,c);
    rect(0,0,W,H,"#ffffff");
    text(page.title,42,45,32,ink,700,"left",890);
    text("ATIMA-FL",1158,45,19,blue,700,"right",190);
    text(meta[0],42,88,18,muted);
    text(meta[1],42,116,18,muted);
    rect(42,141,1116,1,"#c9d8e6");
    const final=t("Final test","Test finale"),validation=t("Validation","Validazione");
    if(page.cells){
      const labels=s.labels,n=labels.length;
      const split=page.round?validation+" · R"+page.round:final;
      text(split,42,167,18,blue,700);
      text(t("Actual ↓   Predicted →","Reale ↓   Predetta →"),42,195,16,muted);
      const width=n<=5?820:912,height=n<=5?445:493;
      const x=(W-width)/2,y=786-height,w=width/n,h=height/n;
      const showSupport=page.support.every(finite);
      if(showSupport)text("n",1167,y-14,16,muted,600,"right",50);
      for(let i=0;i<n;i++){
        const cy=y+h*(i+.5),cx=x+w*(i+.5);
        const size=Math.min(n<=5?18:15,h*.72);
        text(labels[i],x-12,cy,size,ink,600,"right",x-28);
        if(showSupport)text(page.support[i],1167,cy,size,muted,400,"right",60);
        ctx.save();ctx.translate(cx,y-10);
        if(n>5)ctx.rotate(-Math.PI*.33);
        text(labels[i],0,0,size,ink,600,n<=5?"center":"left",n<=5?w-8:132);ctx.restore();
        for(let j=0;j<n;j++){
          const v=page.cells[i][j],colors=finite(v)?matrixColors(v,dark):{bg:"#f0f1f3",fg:muted};
          rect(x+j*w+1,y+i*h+1,w-2,h-2,colors.bg);
          text(percent(v),x+(j+.5)*w,cy,n<=5?23:Math.min(15,h*.66),colors.fg,600,"center",w-6);
        }
      }
      text(t("Row percentages · — no support","Percentuali per riga · — classe senza esempi")+
        (showSupport?t(" · n = samples per seed"," · n = esempi per seed"):""),W/2,803,16,muted,400,"center",1116);
      const legendX=(W-260)/2;
      for(let i=0;i<100;i++)rect(legendX+2.6*i,826,3,12,matrixColors(i/99,dark).bg);
      text("0%",legendX-8,832,14,ink,400,"right",60);text("100%",legendX+268,832,14);
      return;
    }
    const proportion=!["mcc","loss"].includes(page.key);
    const val=n=>!finite(n)?"—":proportion?fmt(100*n,3)+"%":fmt(n,4);
    const observed=page.lines.flatMap(l=>l.points.map(p=>p[1]).filter(finite));
    const x=111,y=260,w=1035,h=460;
    for(const [i,l] of page.lines.entries()){
      const left=42+i*550;
      rect(left,170,26,5,l.color);
      text(l.label,left+38,173,19,l.color,700,"left",240);
      text(final+"   "+val(l.test),left+285,173,18,ink,600,"left",245);
    }
    const note=({
      miss:t("True intrusions classified as benign / all true intrusions","Intrusioni classificate come benigne sul totale delle intrusioni"),
      alarm:t("Benign samples classified as intrusions / all benign samples","Esempi benigni classificati come intrusioni sul totale dei benigni"),
      type:t("Wrong subtype / all true intrusions, excluding missed cases from the numerator","Tipo errato sul totale delle intrusioni. I casi predetti benigni sono esclusi dal numeratore."),
      alert:t("True alerts / all predicted alerts","Allarmi corretti sul totale degli allarmi")
    })[page.key];
    if(!observed.length){
      text(final,W/2,245,21,muted,600,"center",800);
      for(const [i,l] of page.lines.entries()){
        const cy=370+150*i;
        text(l.label,W/2,cy,26,l.color,600,"center",800);
        text(val(l.test),W/2,cy+55,47,ink,700,"center",800);
      }
    }else{
      const low=Math.min(...observed),high=Math.max(...observed);
      const margin=Math.max((high-low)*.08,proportion ? .0001 : .001);
      const lo=Math.max(page.key==="mcc"?-1:0,low-margin),hi=Math.min(page.key==="loss"?Infinity:1,high+margin);
      const X=r=>x+w*(s.cap===1 ? .5 : (r-1)/(s.cap-1)),Y=v=>y+h*(hi-v)/(hi-lo);
      const digits=Math.max(0,Math.min(6,Math.ceil(-Math.log10((hi-lo)*(proportion?100:1)/5))));
      const active=c.attack!=="none"&&Number.isInteger(c.attack_start)&&Number.isInteger(c.attack_end)&&c.attack_start>=1&&c.attack_end>=c.attack_start&&c.attack_end<=s.cap;
      text(validation+(proportion?" (%)":""),42,225,18,muted,600);
      if(active){
        text(t("Shaded area · attack window","Fascia colorata · attacco attivo"),1146,225,17,muted,400,"right",600);
        rect(X(c.attack_start),y,Math.max(2,X(c.attack_end)-X(c.attack_start)),h,"#fff2e9");
      }
      for(let i=0;i<=5;i++){
        const v=lo+(hi-lo)*i/5,cy=Y(v);
        rect(x,cy,w,1,"#d1dce7");
        text(fmt(v*(proportion?100:1),digits),x-14,cy,17,muted,400,"right",85);
      }
      const tick=Math.max(1,Math.ceil(s.cap/10));
      for(let r=1;r<=s.cap;r++)if(r===1||r===s.cap||(r%tick===0&&r-1>=tick*.6&&s.cap-r>=tick*.6)){
        text(r,X(r),y+h+26,17,muted,400,"center",70);
      }
      text("Round",x+w/2,780,17,ink,600,"center",200);
      for(const l of [...page.lines].reverse()){
        ctx.strokeStyle=l.color;ctx.lineWidth=3.5;ctx.lineJoin="round";
        ctx.setLineDash(l.label==="No Attack"&&s.paired?[9,5]:[]);
        ctx.beginPath();let last=null;
        for(const [r,v] of l.points){
          if(!finite(v))continue;
          if(last===r-1)ctx.lineTo(X(r),Y(v));else ctx.moveTo(X(r),Y(v));
          last=r;
        }
        ctx.stroke();ctx.setLineDash([]);
        for(const [i,[r,v]] of l.points.entries()){
          if(!finite(v))continue;
          if(l.points[i-1]?.[0]===r-1&&finite(l.points[i-1][1])||l.points[i+1]?.[0]===r+1&&finite(l.points[i+1][1]))continue;
          ctx.beginPath();ctx.arc(X(r),Y(v),4,0,Math.PI*2);ctx.fillStyle=l.color;ctx.fill();
        }
      }
    }
    if(note)text(note,42,820,16,muted);
  }

  // Embed one opaque JPEG per page. PDF structure contains only fixed commands
  // and numeric offsets. All imported strings are drawn as pixels, never PDF syntax.
  function pdf(s,pages){
    const chunks=[],offsets=[0],canvas=document.createElement("canvas");
    let bytes=0;
    function write(part){
      const blob=new Blob([part]);chunks.push(blob);bytes+=blob.size;
    }
    function object(id,body){
      offsets[id]=bytes;write(id+" 0 obj\n"+body+"\nendobj\n");
    }
    write("%PDF-1.4\n%âãÏÓ\n");
    object(1,"<< /Type /Catalog /Pages 2 0 R >>");
    object(2,"<< /Type /Pages /Count "+pages.length+" /Kids ["+pages.map((_,i)=>(3+3*i)+" 0 R").join(" ")+"] >>");
    const content="q 842 0 0 595 0 0 cm /Plot Do Q\n";
    for(const [i,page] of pages.entries()){
      draw(canvas,s,page,3);
      // Keep the download in the click event, even when automatic downloads
      // outside a user gesture are blocked. Encode only one page at a time.
      const url=canvas.toDataURL("image/jpeg",.97),prefix="data:image/jpeg;base64,";
      if(!url.startsWith(prefix))throw Error("JPEG encoding failed");
      const raw=atob(url.slice(prefix.length)),img=new Uint8Array(raw.length);
      for(let j=0;j<raw.length;j++)img[j]=raw.charCodeAt(j);
      const id=3+3*i;
      object(id,"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Resources << /XObject << /Plot "+(id+2)+" 0 R >> >> /Contents "+(id+1)+" 0 R >>");
      object(id+1,"<< /Length "+content.length+" >>\nstream\n"+content+"endstream");
      offsets[id+2]=bytes;
      write((id+2)+" 0 obj\n<< /Type /XObject /Subtype /Image /ColorSpace /DeviceRGB /BitsPerComponent 8 /Width "+canvas.width+" /Height "+canvas.height+" /Filter /DCTDecode /Length "+img.length+" >>\nstream\n");
      write(img);write("\nendstream\nendobj\n");
    }
    canvas.width=0;
    const start=bytes;
    write("xref\n0 "+offsets.length+"\n0000000000 65535 f \n");
    for(const offset of offsets.slice(1))write(String(offset).padStart(10,"0")+" 00000 n \n");
    write("trailer\n<< /Size "+offsets.length+" /Root 1 0 R >>\nstartxref\n"+start+"\n%%EOF\n");
    return new Blob(chunks,{type:"application/pdf"});
  }
  function mount(host,runs,controls){
    const s=study(runs,controls),bar=node("div",undefined,"rx-row report-controls");
    const figure=node("div",undefined,"report-preview"),canvas=node("canvas"),status=node("p","","rx-note");
    status.setAttribute("role","status");canvas.setAttribute("role","img");
    figure.append(canvas);
    const final=t("Final test","Test finale");
    const split=choiceControl(t("Matrix source","Origine matrice"),[["",final],...s.rounds.map(r=>[r,t("Validation","Validazione")+" · R"+r])],"");
    const chart=choiceControl(t("Chart","Grafico"),[],"");
    const single=node("button",t("Single PDF","PDF singolo"),"secondary"),all=node("button");
    single.type=all.type="button";single.dataset.pdf="one";all.dataset.pdf="all";
    bar.append(chart.label,split.label,single,all);
    const data=node("details"),summary=node("summary",t("Final test metrics","Metriche del test finale"));
    data.append(summary,dataTable([t("Metric","Metrica"),...(s.paired?[name(controls[0].config)]:[]),name(s.cfg)],
      s.pages.map(p=>[p.title,...p.lines.map(l=>score(l.test,!["mcc","loss"].includes(p.key)))])));
    host.append(bar,status,figure,data);
    let list=[];
    function preview(){
      const page=list.find(p=>p.key===chart.select.value);
      figure.hidden=!page;single.disabled=!page;
      if(!page)return;
      canvas.classList.toggle("large-matrix",!!page.cells&&s.labels.length>8);
      canvas.setAttribute("aria-label",page.title+" · "+metadata(s,page.config||s.cfg).join(" · "));
      draw(canvas,s,page,1.5,document.documentElement.dataset.theme==="dark");
    }
    canvas.atimaRefresh=preview;
    function update(){
      const selected=chart.select.value,matrices=s.matrices(Number(split.select.value));
      list=[...s.pages,...matrices];
      chart.select.replaceChildren();
      for(const page of list){
        const option=node("option",page.title);option.value=page.key;chart.select.append(option);
      }
      chart.select.value=matrices.find(p=>p.key===selected)?.key||(matrices.at(-1)||list[0])?.key||"";
      chart.select.disabled=all.disabled=!list.length;
      all.textContent=t("All charts","Tutti i grafici")+" · PDF ("+list.length+")";
      status.textContent=matrices.length<(s.paired?2:1)?t("Missing or inconsistent matrices omitted for this split.","Matrici assenti o incoerenti escluse per questa selezione."):"";
      if(s.seeds.length>1)status.textContent+=" "+t("Equal seed weights. Gaps indicate missing values.","Ogni seed pesa allo stesso modo. Le interruzioni indicano dati mancanti.");
      preview();
    }
    function save(pages){
      for(const el of [chart.select,split.select,single,all])el.disabled=true;
      const previous=status.textContent;
      status.textContent=t("Preparing PDF…","Preparazione PDF…");
      try{
        const blob=pdf(s,pages),link=node("a");
        link.href=URL.createObjectURL(blob);
        const tag=[name(s.cfg),s.labels.length+"c",s.cfg.partition,s.cfg.attack_params?.relative_budget,
          (s.cfg.malicious_clients?.length??0)+"m",s.cfg.aggregation,s.cfg.defenses?.[0]?.id,
          s.cap+"r",s.seeds.length>10?s.seeds.length+"seeds":"s"+s.seeds.join("_"),
          pages.length===1?pages[0].key:"all",split.select.value?"R"+split.select.value:"test"].filter(v=>v!=null).join("-");
        link.download="ATIMA-"+tag.replace(/[^a-zA-Z0-9._-]+/g,"-").slice(0,160)+".pdf";
        document.body.append(link);link.click();link.remove();setTimeout(()=>URL.revokeObjectURL(link.href),30000);
        status.textContent=previous;
      }catch{
        status.textContent=t("PDF unavailable. Try a single chart.","PDF non disponibile. Prova con un solo grafico.");
      }finally{
        for(const el of [chart.select,split.select,single,all])el.disabled=false;
      }
    }
    split.select.addEventListener("change",update);chart.select.addEventListener("change",preview);
    single.addEventListener("click",()=>save(list.filter(p=>p.key===chart.select.value)));
    all.addEventListener("click",()=>save(list));update();
  }
  function panel(runs,controls=[],label=t("Charts & PDF","Grafici e PDF")){
    const el=node("details",undefined,"report-panel"),body=node("div");
    el.append(node("summary",label),body);
    el.addEventListener("toggle",()=>{
      if(el.open)mount(body,runs,controls);else body.replaceChildren();
    });
    return el;
  }
  return {mount,panel,study,matrixColors,percent,refresh};
})();

"use strict";

// Browser-only paired analysis. The test split is never a validation round.
const RecoveryStudy=(()=>{
  const same=(a,b)=>JSON.stringify(a)===JSON.stringify(b);
  const mean=xs=>xs.length?xs.reduce((a,b)=>a+b,0)/xs.length:null;
  const finite=Number.isFinite;
  const complete=xs=>xs.length&&xs.every(finite)?mean(xs):null;
  const metrics=["miss","type","f1","alarm"];
  const benignIndex=labels=>{
    const ids=labels.map((v,i)=>/^(normal|benign)$/i.test(v.trim())?i:-1).filter(i=>i>=0);
    return ids.length===1?ids[0]:-1;
  };
  function evidence(row,labels){
    const m=row?.confusion_matrix,report=row?.per_class;
    if(!Array.isArray(m)||m.length!==labels.length||!report||
       (row.classes!==undefined&&!same(row.classes,labels))||
       Object.keys(report).length!==labels.length)return null;
    const support=[],pred=labels.map(()=>0);
    let total=0;
    for(let i=0;i<m.length;i++){
      if(!Array.isArray(m[i])||m[i].length!==m.length)return null;
      let count=0;
      for(let j=0;j<m.length;j++){
        const n=m[i][j];
        if(!Number.isSafeInteger(n)||n<0)return null;
        count+=n;pred[j]+=n;
      }
      if(report[labels[i]]?.support!==count)return null;
      total+=count;support.push(count);
    }
    if(!Number.isSafeInteger(total)||!total||(row.samples!==undefined&&row.samples!==total))return null;
    return {m,support,pred};
  }
  function rates(e,b,omit){
    if(!e||b<0)return {};
    let n=0,miss=0,wrong=0;
    for(let i=0;i<e.m.length;i++){
      if(i===b||omit.has(i))continue;
      n+=e.support[i];miss+=e.m[i][b];wrong+=e.support[i]-e.m[i][b]-e.m[i][i];
    }
    return {miss:n?100*miss/n:null,type:n&&e.m.length>2?100*wrong/n:null,
      alarm:e.support[b]?100*(e.support[b]-e.m[b][b])/e.support[b]:null,n};
  }
  function observation(row,labels,b,omit){
    const matrix=evidence(row,labels);
    return {matrix,...rates(matrix,b,omit),f1:finite(row?.macro_f1)?100*row.macro_f1:null};
  }
  function delta(a,c,k){
    if(!finite(a?.[k])||!finite(c?.[k]))return null;
    if(k!=="f1"&&!same(a.matrix?.support,c.matrix?.support))return null;
    return k==="f1"?c[k]-a[k]:a[k]-c[k];
  }
  // Audited keys are canonical JSON produced by the local reader, never file-provided IDs.
  function protocol(run,ignoreMethod=false){
    const raw=run.seed_condition?.key;
    if(!raw)return null;
    const x=JSON.parse(raw);
    // Runtime resolves 0 to the paired control's last valid round. Only the
    // observed length can replace that sentinel, never a conflicting cap.
    const cap=x.config.paired_rounds;
    if(cap!==undefined&&cap!==0&&cap!==x.round)return null;
    delete x.config.paired_rounds;
    delete x.attack_source;
    for(const k of ["attack","attack_params","malicious_clients","attack_start","attack_end"])delete x.config[k];
    if(ignoreMethod){
      for(const k of ["aggregation","aggregation_params","defenses"])delete x.config[k];
      for(const k of Object.keys(x.source))if(/^component\/(aggregation|defense)\//.test(k))delete x.source[k];
    }
    return JSON.stringify(x);
  }
  function cohorts(values){
    const {groups,excluded}=seedCohorts(values),out=[];
    let duplicates=0,unmatched=0;
    for(const [key,runs] of groups){
      if(runs[0].config.attack==="none")continue;
      const chosen=seedChosen(key,runs);
      duplicates+=runs.length-chosen.length;
      const signature=protocol(runs[0]);
      const pairs=seedMatched(chosen,values).filter(p=>signature&&signature===protocol(p.clean));
      unmatched+=chosen.length-pairs.length;
      if(pairs.length)out.push({key,pairs,expected:seedBuckets(runs).length,run:runs[0]});
    }
    out.sort((a,b)=>b.pairs.length-a.pairs.length||a.key.localeCompare(b.key));
    return {out,excluded:excluded.length,duplicates,unmatched};
  }
  function prepare(group,omit=new Set()){
    const labels=group.run.classes,b=benignIndex(labels),cfg=group.run.config;
    const start=cfg.attack_start,end=cfg.attack_end,cap=group.run.round;
    const windowOK=Number.isInteger(start)&&Number.isInteger(end)&&start>0&&end>=start&&end<=cap&&cap<=1000;
    function project(run){
      const hist=new Map();
      for(const row of run.history)if(row.round<=cap)hist.set(row.round,observation(row,labels,b,omit));
      return {hist,test:observation(run.metrics.test,labels,b,omit)};
    }
    const pairs=group.pairs.map(({run,clean})=>({seed:run.config.seed,a:project(run),c:project(clean)}));
    return {labels,b,start,end,cap,windowOK,pairs};
  }
  function calibration(pairs,k,lo,end){
    const diffs=[];
    // Bound the quadratic comparison, even for unusually large campaigns.
    if(pairs.length*(pairs.length-1)/2*(end-lo+1)>500000)return null;
    for(let r=lo;r<=end;r++){
      const rows=pairs.map(p=>p.c.hist.get(r));
      if(!rows.every(row=>finite(row?.[k])))continue;
      if(k!=="f1"&&!rows.every(row=>same(row.matrix.support,rows[0].matrix.support)))continue;
      for(let i=0;i<rows.length;i++)for(let j=0;j<i;j++)diffs.push(Math.abs(rows[i][k]-rows[j][k]));
    }
    return diffs.sort((a,b)=>a-b);
  }
  function quantile(sorted,q){
    if(!sorted?.length)return null;
    const pos=(sorted.length-1)*q/100,i=Math.floor(pos);
    return sorted[i]+(pos-i)*(sorted[Math.ceil(pos)]-sorted[i]);
  }
  function track(pair,k,from,to,threshold,duration){
    let streak=0,confirm=null,exit=null,seen=0,last=null;
    for(let r=from;r<=to;r++){
      const d=delta(pair.a.hist.get(r),pair.c.hist.get(r),k);
      last=finite(d)&&finite(threshold)?d<=threshold:null;
      if(finite(d))seen++;
      streak=last?streak+1:0;
      if(streak===duration&&confirm===null)confirm=r;
      if(confirm!==null&&last===false&&exit===null)exit=r;
    }
    return {first:confirm===null?null:confirm-duration+1,confirm,exit,seen,last};
  }
  function series(pairs,k,from,to){
    const rows=[];
    for(let r=from;r<=to;r++){
      const values=pairs.map(p=>delta(p.a.hist.get(r),p.c.hist.get(r),k));
      rows.push({round:r,value:complete(values),values});
    }
    return rows;
  }
  function matrices(pair,phase,start,end,cap){
    const list=[];
    function add(a,c){
      if(!a||!c||!same(a.support,c.support))return false;
      list.push({a,c});return true;
    }
    if(phase==="test")add(pair.a.test.matrix,pair.c.test.matrix);
    else{
      const [from,to]=phase==="during"?[start,end]:phase==="before"?[1,start-1]:[end+1,cap];
      for(let r=from;r<=to;r++)if(!add(pair.a.hist.get(r)?.matrix,pair.c.hist.get(r)?.matrix))return [];
    }
    return list;
  }
  function transitions(study,phase,omit){
    const {pairs,labels,start,end,cap}=study;
    const blocks=pairs.map(p=>matrices(p,phase,start,end,cap));
    if(blocks.some(x=>!x.length))return [];
    const result=[];
    for(let i=0;i<labels.length;i++){
      if(omit.has(i)||blocks.some(rows=>rows.some(x=>!x.a.support[i])))continue;
      for(let j=0;j<labels.length;j++){
        if(j===i)continue;
        const each=blocks.map(rows=>{
          const rate=k=>mean(rows.map(x=>100*x[k].m[i][j]/x[k].support[i]));
          const a=rate("a"),c=rate("c");
          return {a,c,d:a-c};
        });
        if(!each.some(x=>x.a||x.c))continue;
        result.push({i,j,a:mean(each.map(x=>x.a)),c:mean(each.map(x=>x.c)),
          d:mean(each.map(x=>x.d)),up:each.filter(x=>x.d>1e-9).length,
          down:each.filter(x=>x.d< -1e-9).length});
      }
    }
    return result;
  }
  return {cohorts,prepare,protocol,delta,mean,complete,calibration,quantile,track,series,transitions,matrices,metrics,
    benignIndex,evidence,rates};
})();

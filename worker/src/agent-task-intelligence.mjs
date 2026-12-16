const clamp = (value, min, max) => Math.min(max, Math.max(min, Number.isFinite(value) ? value : min));
const clean = (value, max = 1000) => typeof value === "string" ? value.replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F]/g, " ").trim().slice(0, max) : "";
const ID = /^[A-Za-z0-9._:-]{8,128}$/;
const SECRET = /(?:bearer\s+)[A-Za-z0-9._~+/-]+=*|(?:api[_-]?key|token|password|secret)\s*[:=]\s*[^\s,;]+/gi;

export function evaluateSolutionCandidates(candidates) {
 if (!Array.isArray(candidates) || candidates.length < 1 || candidates.length > 10) return { valid: false, reason: "invalid_candidate_count" };
 const seen = new Set(), scored = [];
 for (const item of candidates) {
  if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.id !== "string" || !ID.test(item.id) || seen.has(item.id)) return { valid: false, reason: "invalid_candidate" };
  seen.add(item.id);
  const name = clean(item.name, 120), rationale = clean(item.rationale, 800);
  if (!name || !rationale) return { valid: false, reason: "candidate_explanation_required" };
  const security = clamp(item.security, 0, 5), success = clamp(item.successLikelihood, 0, 5), cost = clamp(item.costEfficiency, 0, 5), reversible = clamp(item.reversibility, 0, 5);
  scored.push({ id:item.id, name, rationale, scores:{security,successLikelihood:success,costEfficiency:cost,reversibility:reversible}, score:Number((security*0.4+success*0.3+cost*0.15+reversible*0.15).toFixed(2)), blocked:security<3, requiresReview:true });
 }
 scored.sort((a,b)=>Number(a.blocked)-Number(b.blocked)||b.score-a.score||a.id.localeCompare(b.id));
 return { valid:true, candidates:scored, recommendation:scored.find(x=>!x.blocked)?.id||null, autoSelect:false };
}

export function identifyMissingInformation({ required=[], supplied={} }={}) {
 if (!Array.isArray(required) || required.length>50 || !supplied || typeof supplied!=="object" || Array.isArray(supplied)) return { valid:false, reason:"invalid_input" };
 const missing=[], present=[];
 for(const field of required){if(typeof field!=="string"||! /^[A-Za-z0-9_.-]{1,80}$/.test(field))return {valid:false,reason:"invalid_field"};const value=supplied[field];if(value===undefined||value===null||(typeof value==="string"&&!value.trim()))missing.push(field);else present.push(field);}
 return {valid:true,complete:missing.length===0,missing,present};
}

export function validateEvidenceSources(sources, { now=Date.now(), maxAgeMs=90*86400000 }={}) {
 if(!Array.isArray(sources)||sources.length>50)return {valid:false,reason:"invalid_sources"};
 const checked=sources.map(source=>{
  const url=clean(source?.url,2048), title=clean(source?.title,200), publishedAt=typeof source?.publishedAt==="number"?source.publishedAt:Date.parse(source?.publishedAt||"");
  let host="";try{const parsed=new URL(url);host=parsed.hostname;if(!["https:","http:"].includes(parsed.protocol)||parsed.username||parsed.password)host="";}catch{}
  const age=Number.isFinite(publishedAt)?now-publishedAt:null;
  return {id:clean(source?.id,128),title,host,publishedAt:Number.isFinite(publishedAt)?publishedAt:null,verified:source?.verified===true,accessible:source?.accessible===true,stale:age===null||age>maxAgeMs||age<0,usable:Boolean(host&&title&&source?.verified===true&&source?.accessible===true&&age!==null&&age>=0&&age<=maxAgeMs)};
 });
 return {valid:true,sources:checked,usableCount:checked.filter(x=>x.usable).length,allClaimsNeedCitation:true};
}

export function compareInformationVersions(records,{now=Date.now(),freshWithinMs=30*86400000}={}) {
 if(!Array.isArray(records)||records.length>100)return {valid:false,reason:"invalid_records"};
 const items=records.map(record=>{const timestamp=typeof record?.updatedAt==="number"?record.updatedAt:Date.parse(record?.updatedAt||"");return {id:clean(record?.id,128),topic:clean(record?.topic,120),value:clean(record?.value,1000),updatedAt:Number.isFinite(timestamp)?timestamp:null,isCurrent:Number.isFinite(timestamp)&&timestamp<=now&&now-timestamp<=freshWithinMs};});
 const groups={};for(const item of items){if(!item.topic)continue;(groups[item.topic]??=[]).push(item);}
 const topics=Object.entries(groups).map(([topic,versions])=>({topic,versions:versions.sort((a,b)=>(b.updatedAt??-Infinity)-(a.updatedAt??-Infinity)),preferred:versions.filter(x=>x.isCurrent).sort((a,b)=>b.updatedAt-a.updatedAt)[0]?.id??null,needsRefresh:!versions.some(x=>x.isCurrent)}));
 return {valid:true,topics};
}

export function detectInformationConflicts(claims) {
 if(!Array.isArray(claims)||claims.length>100)return {valid:false,reason:"invalid_claims"};
 const groups=new Map();
 for(const claim of claims){const topic=clean(claim?.topic,120).toLocaleLowerCase("tr");const value=clean(claim?.value,500);if(!topic||!value)continue;const normalized=value.toLocaleLowerCase("tr").replace(/\s+/g," ");if(!groups.has(topic))groups.set(topic,new Map());const group=groups.get(topic);if(!group.has(normalized))group.set(normalized,[]);group.get(normalized).push(clean(claim?.sourceId,128));}
 const conflicts=[];for(const [topic,values] of groups){if(values.size>1)conflicts.push({topic,alternatives:[...values].map(([value,sourceIds])=>({value,sourceIds})),resolution:"unresolved",requiresReview:true});}
 return {valid:true,conflicts,conflictCount:conflicts.length,autoResolve:false};
}

export function updateTaskProgress({taskId,checkpoints,completedCheckpointIds=[]}={}) {
 if(typeof taskId!=="string"||!ID.test(taskId)||!Array.isArray(checkpoints)||checkpoints.length>100||!Array.isArray(completedCheckpointIds))return {valid:false,reason:"invalid_progress"};
 const ids=new Set();for(const item of checkpoints){if(!item||typeof item.id!=="string"||!ID.test(item.id)||ids.has(item.id)||!clean(item.title,160))return {valid:false,reason:"invalid_checkpoint"};ids.add(item.id);}
 if(completedCheckpointIds.some(id=>!ids.has(id))||new Set(completedCheckpointIds).size!==completedCheckpointIds.length)return {valid:false,reason:"unknown_or_duplicate_completion"};
 const completed=new Set(completedCheckpointIds);return {valid:true,taskId,total:checkpoints.length,completed:completed.size,remaining:checkpoints.length-completed.size,percent:checkpoints.length?Math.round(completed.size/checkpoints.length*100):0,checkpoints:checkpoints.map(item=>({id:item.id,title:clean(item.title,160),status:completed.has(item.id)?"completed":"pending"}))};
}

export function recordVerifiedLesson({id,lesson,evidence, outcome, approved=false, now=Date.now()}={}) {
 if(typeof id!=="string"||!ID.test(id)||!clean(lesson,500)||!clean(evidence,1000)||!["success","failure"].includes(outcome))return {saved:false,reason:"invalid_lesson"};
 if(approved!==true)return {saved:false,reason:"approval_required"};
 const safeEvidence=clean(evidence,1000).replace(SECRET,"[REDACTED]");
 return {saved:true,lesson:{id,lesson:clean(lesson,500),evidence:safeEvidence,outcome,verified:true,createdAt:now}};
}

export async function appendDecisionRecord({id,decision,reason,evidence=[],alternatives=[],approved=false,store,now=Date.now()}={}) {
 if(typeof id!=="string"||!ID.test(id)||!clean(decision,300)||!clean(reason,1200)||!Array.isArray(evidence)||evidence.length>20||!Array.isArray(alternatives)||alternatives.length>10)return {saved:false,reason:"invalid_decision"};
 if(approved!==true)return {saved:false,reason:"approval_required"};
 if(typeof store?.append!=="function")return {saved:false,reason:"decision_store_unavailable"};
 const record={id,decision:clean(decision,300),reason:clean(reason,1200),evidence:evidence.map(x=>clean(x,300)),alternatives:alternatives.map(x=>clean(x,300)),createdAt:now,immutable:true};
 try{const result=await store.append(record);return result?.saved===true?{saved:true,record}:{saved:false,reason:"decision_already_exists"};}catch{return {saved:false,reason:"decision_store_error"};}
}

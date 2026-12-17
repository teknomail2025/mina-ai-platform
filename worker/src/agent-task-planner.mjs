const PRIORITY = new Set(["low", "normal", "high", "critical"]);
const STATUS = new Set(["proposed", "planned", "in_progress", "blocked", "completed", "cancelled"]);
const TRANSITIONS = { proposed: new Set(["planned", "cancelled"]), planned: new Set(["in_progress", "blocked", "cancelled"]), in_progress: new Set(["blocked", "completed", "planned", "cancelled"]), blocked: new Set(["planned", "in_progress", "cancelled"]), completed: new Set(), cancelled: new Set() };
const SAFE_ID = /^[a-zA-Z0-9._:-]{8,128}$/;
function cleanText(value, max) { return typeof value === "string" ? value.trim().slice(0, max) : ""; }
export function validateAgentTask(input, now = Date.now()) {
 if (!input || typeof input !== "object" || Array.isArray(input)) return { valid: false, reason: "invalid_task" };
 const title = cleanText(input.title, 160), description = cleanText(input.description, 2000), priority = String(input.priority || "normal").toLowerCase();
 if (!title || !description) return { valid: false, reason: "title_and_description_required" };
 if (!PRIORITY.has(priority)) return { valid: false, reason: "invalid_priority" };
 const dueAt = input.dueAt == null ? null : (typeof input.dueAt === "number" ? input.dueAt : Date.parse(input.dueAt));
 if (dueAt !== null && (!Number.isFinite(dueAt) || dueAt < now - 86400000 || dueAt > now + 366 * 86400000)) return { valid: false, reason: "invalid_due_date" };
 const dependencies = input.dependencies == null ? [] : input.dependencies;
 if (!Array.isArray(dependencies) || dependencies.length > 20 || dependencies.some(x => typeof x !== "string" || !SAFE_ID.test(x)) || new Set(dependencies).size !== dependencies.length) return { valid: false, reason: "invalid_dependencies" };
 const tags = input.tags == null ? [] : input.tags;
 if (!Array.isArray(tags) || tags.length > 10 || tags.some(x => typeof x !== "string" || !/^[\p{L}\p{N} _-]{1,32}$/u.test(x))) return { valid: false, reason: "invalid_tags" };
 return { valid: true, task: { title, description, priority, dueAt, dependencies: [...dependencies], tags: tags.map(x => x.trim()), requiresApproval: input.requiresApproval !== false, status: "proposed" } };
}
export function prioritizeAgentTasks(tasks, now = Date.now()) {
 if (!Array.isArray(tasks)) return [];
 const weights = { critical: 400, high: 300, normal: 200, low: 100 };
 return tasks.map((task, index) => ({ task, index, score: (weights[task.priority] || 0) + (Number.isFinite(task.dueAt) ? Math.max(0, 100 - Math.floor((task.dueAt - now) / 86400000)) : 0) })).sort((a,b) => b.score-a.score || a.index-b.index).map(x=>x.task);
}
export function evaluateAgentTaskStart(task, allTasks, approval = null) {
 if (!task || !Array.isArray(allTasks)) return { allowed: false, reason: "task_not_found" };
 if (!STATUS.has(task.status) || !["planned","blocked"].includes(task.status)) return { allowed: false, reason: "invalid_task_state" };
 const byId = new Map(allTasks.map(x=>[x.id,x]));
 const missing = (task.dependencies||[]).filter(id=>!byId.has(id));
 if (missing.length) return { allowed:false, reason:"dependency_missing", dependencies:missing };
 const unfinished = (task.dependencies||[]).filter(id=>byId.get(id).status!=="completed");
 if (unfinished.length) return { allowed:false, reason:"dependencies_incomplete", dependencies:unfinished };
 if (task.requiresApproval !== false && (!approval || approval.approved !== true || approval.taskId !== task.id || approval.used === true)) return { allowed:false, reason:"approval_required" };
 return { allowed:true };
}
export async function createAgentTask({input,store,ownerId,idempotencyKey,requestFingerprint,now=Date.now()}) {
 const v=validateAgentTask(input,now);
 if(!v.valid)return {created:false,reason:v.reason};
 if(typeof store?.create!=="function")return {created:false,reason:"task_store_unavailable"};
 if(typeof input.id!=="string"||!SAFE_ID.test(input.id))return {created:false,reason:"invalid_task_id"};
 if(typeof ownerId!=="string"||!ownerId.trim())return {created:false,reason:"invalid_owner"};
 const task={...v.task,id:input.id,createdAt:now,updatedAt:now,version:1};
 try {
  const r=await store.create({task,ownerId,idempotencyKey,requestFingerprint,now});
  if(r?.created!==true)return {created:false,reason:r?.reason|| (r?.duplicate?"duplicate_task":"task_already_exists"),taskId:r?.taskId};
  return {created:true,task};
 } catch { return {created:false,reason:"task_store_error"}; }
}
export async function claimAgentTask({task,allTasks,approval,store,ownerId,leaseToken,leaseMs=60000,now=Date.now()}) {
 if(!task||task.status!=="planned")return {claimed:false,reason:"invalid_task_state"};
 const gate=evaluateAgentTaskStart(task,allTasks,approval);
 if(!gate.allowed)return {claimed:false,reason:gate.reason,dependencies:gate.dependencies};
 if(typeof store?.claim!=="function")return {claimed:false,reason:"task_store_unavailable"};
 if(typeof ownerId!=="string"||!ownerId.trim())return {claimed:false,reason:"invalid_owner"};
 try { return await store.claim({taskId:task.id,ownerId,leaseToken,leaseMs,now}); }
 catch { return {claimed:false,reason:"task_store_error"}; }
}
export async function transitionAgentTask({task,nextStatus,allTasks,approval,store,ownerId,note="",now=Date.now()}) {
 if(!task||!STATUS.has(task.status)||!TRANSITIONS[task.status]?.has(nextStatus))return {updated:false,reason:"invalid_status_transition"};
 if(nextStatus==="in_progress")return {updated:false,reason:"claim_required"};
 if(task.status==="in_progress"||nextStatus==="completed")return {updated:false,reason:"lease_lifecycle_operation_required"};
 if(typeof store?.transition!=="function")return {updated:false,reason:"task_store_unavailable"};
 if(typeof ownerId!=="string"||!ownerId.trim()||!Number.isInteger(task.version)||task.version<1)return {updated:false,reason:"invalid_owner_or_task_version"};
 const updated={...task,status:nextStatus,updatedAt:now,lastNote:cleanText(note,500),version:task.version+1};
 try {
  const r=await store.transition({taskId:task.id,ownerId,expectedVersion:task.version,fromStatus:task.status,toStatus:nextStatus,note:updated.lastNote,now});
  if(r?.updated!==true)return {updated:false,reason:r?.reason==="concurrent_update"?"concurrent_update":(r?.reason||"task_store_error")};
  return {updated:true,task:{...updated,version:r.version??updated.version}};
 } catch { return {updated:false,reason:"task_store_error"}; }
}
export function summarizeAgentTasks(tasks,now=Date.now()) {
 const list=Array.isArray(tasks)?tasks:[];
 return {total:list.length,proposed:list.filter(x=>x.status==="proposed").length,active:list.filter(x=>["planned","in_progress"].includes(x.status)).length,blocked:list.filter(x=>x.status==="blocked").length,overdue:list.filter(x=>Number.isFinite(x.dueAt)&&x.dueAt<now&&!["completed","cancelled"].includes(x.status)).length,completed:list.filter(x=>x.status==="completed").length};
}
export function decomposeAgentTask({ task, subtasks, maxSubtasks = 10 } = {}) {
 if (!task || typeof task.id !== "string" || !SAFE_ID.test(task.id)) return { valid: false, reason: "invalid_parent_task" };
 if (!Array.isArray(subtasks) || subtasks.length < 2 || subtasks.length > Math.min(10, Math.max(2, maxSubtasks))) return { valid: false, reason: "invalid_subtask_count" };
 const ids = new Set();
 const normalized = [];
 for (const item of subtasks) {
  if (!item || typeof item !== "object" || Array.isArray(item) || typeof item.id !== "string" || !SAFE_ID.test(item.id) || item.id === task.id || ids.has(item.id)) return { valid: false, reason: "invalid_or_duplicate_subtask_id" };
  ids.add(item.id);
  const title = cleanText(item.title, 160), description = cleanText(item.description, 1000);
  if (!title || !description) return { valid: false, reason: "subtask_text_required" };
  const dependencies = item.dependencies == null ? [] : item.dependencies;
  if (!Array.isArray(dependencies) || dependencies.length > 10 || dependencies.some(id => typeof id !== "string" || id === item.id) || new Set(dependencies).size !== dependencies.length) return { valid: false, reason: "invalid_subtask_dependencies" };
  normalized.push({ id: item.id, parentId: task.id, title, description, dependencies: [...dependencies], priority: PRIORITY.has(item.priority) ? item.priority : (PRIORITY.has(task.priority) ? task.priority : "normal"), requiresApproval: true, status: "proposed" });
 }
 for (const item of normalized) if (item.dependencies.some(id => !ids.has(id))) return { valid: false, reason: "unknown_subtask_dependency" };
 const byId = new Map(normalized.map(item => [item.id, item]));
 const pending = new Set(normalized.map(item => item.id));
 const ordered = [];
 while (pending.size) {
  const ready = normalized.filter(item => pending.has(item.id) && item.dependencies.every(id => !pending.has(id)));
  if (!ready.length) return { valid: false, reason: "subtask_dependency_cycle" };
  for (const item of ready) { pending.delete(item.id); ordered.push(byId.get(item.id)); }
 }
 return { valid: true, parentId: task.id, subtasks: ordered, requiresApproval: true, autoExecute: false };
}

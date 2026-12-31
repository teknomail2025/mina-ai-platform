import test from "node:test";
import assert from "node:assert/strict";
import { validateAgentTask, prioritizeAgentTasks, evaluateAgentTaskStart, createAgentTask, transitionAgentTask, summarizeAgentTasks } from "../src/agent-task-planner.mjs";
const now=1800000000000;
const base={id:"task-0000001",title:"Yedekleri doğrula",description:"Yedek dosyalarının bütünlüğünü kontrol et.",priority:"high",dueAt:now+86400000,dependencies:[],requiresApproval:true};
test("validation bounds fields, dates, tags and dependencies",()=>{assert.equal(validateAgentTask(base,now).valid,true);assert.equal(validateAgentTask({...base,title:""},now).reason,"title_and_description_required");assert.equal(validateAgentTask({...base,priority:"urgent-ish"},now).reason,"invalid_priority");assert.equal(validateAgentTask({...base,dueAt:"invalid"},now).reason,"invalid_due_date");assert.equal(validateAgentTask({...base,dependencies:["x"]},now).reason,"invalid_dependencies");});
test("priority ordering is stable and includes urgency",()=>{const t=[{id:"a",priority:"low",dueAt:now+86400000},{id:"b",priority:"high",dueAt:now+30*86400000}];assert.equal(prioritizeAgentTasks(t,now)[0].id,"b");});
test("starting requires completed dependencies and explicit approval",()=>{const dep={id:"task-dep001",status:"planned"},task={...base,status:"planned",dependencies:[dep.id]};assert.equal(evaluateAgentTaskStart(task,[task,dep]).reason,"dependencies_incomplete");dep.status="completed";assert.equal(evaluateAgentTaskStart(task,[task,dep]).reason,"approval_required");assert.equal(evaluateAgentTaskStart(task,[task,dep],{approved:true,taskId:task.id}).allowed,true);});
test("creation writes task and audit event",async()=>{const events=[];let saved;const store={create:async t=>(saved=t,{created:true}),recordEvent:async e=>events.push(e)};const r=await createAgentTask({input:base,store,now});assert.equal(r.created,true);assert.equal(saved.status,"proposed");assert.equal(events[0].event,"created");});
test("transition is approval-gated and uses optimistic concurrency",async()=>{const task={...base,status:"planned",updatedAt:now},store={update:async()=>({updated:true}),recordEvent:async()=>{}};assert.equal((await transitionAgentTask({task,nextStatus:"in_progress",allTasks:[task],store,now})).reason,"approval_required");const ok=await transitionAgentTask({task,nextStatus:"in_progress",allTasks:[task],approval:{approved:true,taskId:task.id},store,now});assert.equal(ok.updated,true);assert.equal(ok.task.status,"in_progress");const conflict=await transitionAgentTask({task,nextStatus:"in_progress",allTasks:[task],approval:{approved:true,taskId:task.id},store:{...store,update:async()=>({updated:false})},now});assert.equal(conflict.reason,"concurrent_update");});
test("terminal tasks cannot be reopened",async()=>{const task={...base,status:"completed"};assert.equal((await transitionAgentTask({task,nextStatus:"in_progress",allTasks:[task],store:{},now})).reason,"invalid_status_transition");});
test("summary reports overdue, blocked, active and completed",()=>{assert.deepEqual(summarizeAgentTasks([{status:"blocked",dueAt:now-100},{status:"in_progress"},{status:"completed"}],now),{total:3,proposed:0,active:1,blocked:1,overdue:1,completed:1});});
test("task decomposition creates bounded approval-gated subtasks in dependency order", async () => {
 const { decomposeAgentTask } = await import("../src/agent-task-planner.mjs");
 const result = decomposeAgentTask({ task: base, subtasks: [
  { id: "task-check02", title: "Checksum doğrula", description: "Yedek checksum değerlerini karşılaştır.", dependencies: ["task-export01"] },
  { id: "task-export01", title: "Yedeği hazırla", description: "Yedeğin doğrulama kopyasını hazırla." }
 ] });
 assert.equal(result.valid, true);
 assert.deepEqual(result.subtasks.map(item => item.id), ["task-export01", "task-check02"]);
 assert.equal(result.subtasks.every(item => item.requiresApproval && item.status === "proposed"), true);
 assert.equal(result.autoExecute, false);
});

test("task decomposition rejects undersized, oversized, duplicate and unknown dependency plans", async () => {
 const { decomposeAgentTask } = await import("../src/agent-task-planner.mjs");
 assert.equal(decomposeAgentTask({ task: base, subtasks: [{ id: "task-one001", title: "A", description: "A" }] }).reason, "invalid_subtask_count");
 const tooMany = Array.from({ length: 11 }, (_, i) => ({ id: "task-item" + String(i).padStart(3, "0"), title: "Task " + i, description: "Description" }));
 assert.equal(decomposeAgentTask({ task: base, subtasks: tooMany }).reason, "invalid_subtask_count");
 assert.equal(decomposeAgentTask({ task: base, subtasks: tooMany, maxSubtasks: Number.NaN }).reason, "invalid_subtask_count");
 assert.equal(decomposeAgentTask({ task: base, subtasks: tooMany, maxSubtasks: "untrusted" }).reason, "invalid_subtask_count");
 assert.equal(decomposeAgentTask({ task: base, subtasks: [
  { id: "task-dup0001", title: "A", description: "A" },
  { id: "task-dup0001", title: "B", description: "B" }
 ] }).reason, "invalid_or_duplicate_subtask_id");
 assert.equal(decomposeAgentTask({ task: base, subtasks: [
  { id: "task-unk0001", title: "A", description: "A", dependencies: ["task-missing1"] },
  { id: "task-unk0002", title: "B", description: "B" }
 ] }).reason, "unknown_subtask_dependency");
});

test("task decomposition rejects dependency cycles and self-dependencies", async () => {
 const { decomposeAgentTask } = await import("../src/agent-task-planner.mjs");
 assert.equal(decomposeAgentTask({ task: base, subtasks: [
  { id: "task-cycle01", title: "A", description: "A", dependencies: ["task-cycle02"] },
  { id: "task-cycle02", title: "B", description: "B", dependencies: ["task-cycle01"] }
 ] }).reason, "subtask_dependency_cycle");
 assert.equal(decomposeAgentTask({ task: base, subtasks: [
  { id: "task-self001", title: "A", description: "A", dependencies: ["task-self001"] },
  { id: "task-self002", title: "B", description: "B" }
 ] }).reason, "invalid_subtask_dependencies");
});

import test from "node:test";
import assert from "node:assert/strict";
import {hashAdminClientIp,recordAdminSecurityEvent,summarizeAdminSecurityWindow} from "../src/admin-security-monitor.mjs";

test("IP addresses are stored as one-way SHA-256 hashes",async()=>{
 const hash=await hashAdminClientIp("203.0.113.9");
 assert.match(hash,/^[a-f0-9]{64}$/);
 assert.notEqual(hash,"203.0.113.9");
});
test("security event writer validates types and never accepts arbitrary reason text",async()=>{
 const calls=[];
 const db={prepare(sql){return {bind(...args){calls.push({sql,args});return {run:async()=>({})}},run:async()=>({})}}};
 const result=await recordAdminSecurityEvent(db,{ip:"203.0.113.9",type:"login_failed",reasonCode:"bad_credentials",attemptCount:2,now:100,id:"event-1"});
 assert.equal(result.severity,"warning");
 assert.ok(calls.some(call=>call.sql.includes("INSERT INTO mina_admin_security_events")));
 assert.ok(calls.every(call=>!JSON.stringify(call.args).includes("203.0.113.9")));
 await assert.rejects(()=>recordAdminSecurityEvent(db,{type:"login_failed",reasonCode:"password is wrong"}));
 await assert.rejects(()=>recordAdminSecurityEvent(db,{type:"raw_password"}));
});
test("window summary detects rate limiting and multi-IP failure bursts",()=>{
 const events=[
  ...Array.from({length:5},(_,i)=>({event_type:"login_failed",ip_hash:String(i).padStart(64,"0"),created_at:950})),
  {event_type:"login_rate_limited",ip_hash:"a".repeat(64),created_at:960},
  {event_type:"login_failed",ip_hash:"b".repeat(64),created_at:600}
 ];
 assert.deepEqual(summarizeAdminSecurityWindow(events,{now:1000,windowSeconds:300}),{
  windowSeconds:300,failedLogins:5,rateLimitedLogins:1,invalidSessions:0,distinctIpCount:6,risk:"high"
 });
});
test("old and future events are excluded from the monitoring window",()=>{
 const summary=summarizeAdminSecurityWindow([
  {event_type:"login_failed",ip_hash:"a".repeat(64),created_at:1},
  {event_type:"login_failed",ip_hash:"b".repeat(64),created_at:1100}
 ],{now:1000,windowSeconds:300});
 assert.equal(summary.failedLogins,0);
 assert.equal(summary.risk,"normal");
});
test("risk becomes elevated after repeated failures",()=>{
 const events=Array.from({length:5},(_,i)=>({event_type:"login_failed",ip_hash:"a".repeat(64),created_at:990+i}));
 assert.equal(summarizeAdminSecurityWindow(events,{now:1000}).risk,"elevated");
});

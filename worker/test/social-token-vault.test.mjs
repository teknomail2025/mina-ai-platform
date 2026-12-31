import test from "node:test";
import assert from "node:assert/strict";
import { webcrypto } from "node:crypto";
import { generateUserDataKey, importUserDataKey } from "../src/user-data-encryption.mjs";
import {
  saveSocialTokenConnection, readSocialTokenConnection, rotateSocialTokenConnection,
  revokeSocialTokenConnection, listSocialTokenConnections
} from "../src/social-token-vault.mjs";

class MemoryD1 {
  constructor() { this.rows = new Map(); }
  prepare(sql) {
    const db = this; let v = [];
    return {
      bind(...args) { v = args; return this; },
      async run() {
        if (sql.startsWith("INSERT INTO mina_social_token_vault")) {
          const [id, owner, provider, hash, encrypted, expires, created, updated] = v;\n          const status = "active", version = 1;
          if ([...db.rows.values()].some(r => r.provider === provider && r.provider_account_hash === hash)) throw new Error("unique_provider_account");
          db.rows.set(id,{connection_id:id,owner_id:owner,provider,provider_account_hash:hash,encrypted_payload_json:encrypted,access_expires_at:expires,status,version,created_at:created,updated_at:updated});
          return {meta:{changes:1}};
        }
        if (sql.startsWith("UPDATE mina_social_token_vault SET status")) {
          const [updated,id,owner]=v; const row=db.rows.get(id);
          if(!row||row.owner_id!==owner||row.status!=="active")return {meta:{changes:0}};
          Object.assign(row,{status:"revoked",encrypted_payload_json:"",version:row.version+1,updated_at:updated});
          return {meta:{changes:1}};
        }
        if (sql.startsWith("UPDATE mina_social_token_vault SET encrypted_payload_json")) {
          const [encrypted,expires,updated,id,owner,provider,version]=v;
          const row=db.rows.get(id);
          if(!row||row.owner_id!==owner||row.provider!==provider||row.status!=="active"||row.version!==version)return {meta:{changes:0}};
          Object.assign(row,{encrypted_payload_json:encrypted,access_expires_at:expires,updated_at:updated,version:row.version+1});
          return {meta:{changes:1}};
        }
        throw new Error("unexpected_run_sql");
      },
      async first() {
        if (sql.startsWith("SELECT provider_account_hash")) {
          const [id,owner,provider,version]=v;
          const row=db.rows.get(id);
          return row&&row.owner_id===owner&&row.provider===provider&&row.status==="active"&&row.version===version?{provider_account_hash:row.provider_account_hash}:null;
        }
        if (sql.startsWith("UPDATE mina_social_token_vault SET encrypted_payload_json")) {
          const [encrypted,expires,updated,id,owner,provider,version]=v;
          const row=db.rows.get(id);
          if(!row||row.owner_id!==owner||row.provider!==provider||row.status!=="active"||row.version!==version)return null;
          Object.assign(row,{encrypted_payload_json:encrypted,access_expires_at:expires,updated_at:updated,version:row.version+1});
          return {version:row.version};
        }
        if (sql.startsWith("SELECT provider, encrypted_payload_json")) {
          const [id,owner]=v,row=db.rows.get(id);
          return row&&row.owner_id===owner&&row.status==="active"?{provider:row.provider,encrypted_payload_json:row.encrypted_payload_json,access_expires_at:row.access_expires_at,version:row.version}:null;
        }
        throw new Error("unexpected_first_sql");
      },
      async all() {
        const [owner]=v;
        return {results:[...db.rows.values()].filter(r=>r.owner_id===owner).map(r=>({
          connection_id:r.connection_id,provider:r.provider,access_expires_at:r.access_expires_at,status:r.status,
          version:r.version,created_at:r.created_at,updated_at:r.updated_at
        }))};
      }
    };
  }
}

const now=1_800_000_000_000;
const allowedScopes=["tweet.write","users.read","offline.access"];
const requiredScopes=["tweet.write","users.read","offline.access"];
const makeTokens=(overrides={})=>({
  providerAccountId:"user-123",accountName:"MinaTest",accessToken:"access-token-secret-value",
  refreshToken:"refresh-token-secret-value",tokenType:"Bearer",grantedScopes:allowedScopes,
  accessExpiresAt:now+3_600_000,refreshTokenExpiresAt:now+30*86400_000,...overrides
});
async function setup(){const db=new MemoryD1();const key=await importUserDataKey(generateUserDataKey(webcrypto),webcrypto);return {db,key};}

test("stores only encrypted token payload and lists metadata without credentials",async()=>{
  const {db,key}=await setup();
  const saved=await saveSocialTokenConnection({db,ownerId:"admin",provider:"x",tokenSet:makeTokens(),encryptionKey:key,allowedScopes,requiredScopes,cryptoApi:webcrypto,now});
  const row=db.rows.get(saved.connectionId);
  assert.equal(row.encrypted_payload_json.includes("access-token-secret-value"),false);
  assert.equal(row.encrypted_payload_json.includes("refresh-token-secret-value"),false);
  const read=await readSocialTokenConnection({db,connectionId:saved.connectionId,ownerId:"admin",encryptionKey:key,cryptoApi:webcrypto});
  assert.equal(read.tokenSet.accessToken,"access-token-secret-value");
  const list=await listSocialTokenConnections({db,ownerId:"admin"});
  assert.equal(JSON.stringify(list).includes("access-token-secret-value"),false);
  assert.equal(list.length,1);
});

test("rotates tokens with version checks and fixed provider account identity",async()=>{
  const {db,key}=await setup();
  const saved=await saveSocialTokenConnection({db,ownerId:"admin",provider:"x",tokenSet:makeTokens(),encryptionKey:key,allowedScopes,requiredScopes,cryptoApi:webcrypto,now});
  const rotated=await rotateSocialTokenConnection({db,connectionId:saved.connectionId,ownerId:"admin",provider:"x",tokenSet:makeTokens({accessToken:"new-access-token-value",refreshToken:"new-refresh-token-value"}),encryptionKey:key,allowedScopes,requiredScopes,expectedVersion:1,cryptoApi:webcrypto,now:now+1000});
  assert.deepEqual(rotated,{rotated:true,version:2,accessExpiresAt:now+3_600_000});
  assert.equal((await rotateSocialTokenConnection({db,connectionId:saved.connectionId,ownerId:"admin",provider:"x",tokenSet:makeTokens(),encryptionKey:key,allowedScopes,requiredScopes,expectedVersion:1,cryptoApi:webcrypto,now:now+2000})).reason,"social_token_version_conflict");
  assert.equal((await rotateSocialTokenConnection({db,connectionId:saved.connectionId,ownerId:"admin",provider:"x",tokenSet:makeTokens({providerAccountId:"other-user"}),encryptionKey:key,allowedScopes,requiredScopes,expectedVersion:2,cryptoApi:webcrypto,now:now+2000})).reason,"social_token_account_mismatch");
});

test("rejects missing required scopes, excess scopes, expired tokens and missing vault key",async()=>{
  const {db,key}=await setup();
  await assert.rejects(saveSocialTokenConnection({db,ownerId:"admin",provider:"x",tokenSet:makeTokens({grantedScopes:["users.read"]}),encryptionKey:key,allowedScopes,requiredScopes,cryptoApi:webcrypto,now}),/social_token_payload_invalid/);
  await assert.rejects(saveSocialTokenConnection({db,ownerId:"admin",provider:"x",tokenSet:makeTokens({grantedScopes:[...allowedScopes,"dm.read"]}),encryptionKey:key,allowedScopes,requiredScopes,cryptoApi:webcrypto,now}),/social_token_payload_invalid/);
  await assert.rejects(saveSocialTokenConnection({db,ownerId:"admin",provider:"x",tokenSet:makeTokens({accessExpiresAt:now}),encryptionKey:key,allowedScopes,requiredScopes,cryptoApi:webcrypto,now}),/social_token_payload_invalid/);
  await assert.rejects(saveSocialTokenConnection({db,ownerId:"admin",provider:"x",tokenSet:makeTokens(),encryptionKey:null,allowedScopes,requiredScopes,cryptoApi:webcrypto,now}),/social_token_vault_unavailable/);
});

test("revocation wipes the encrypted token payload and blocks future reads",async()=>{
  const {db,key}=await setup();
  const saved=await saveSocialTokenConnection({db,ownerId:"admin",provider:"x",tokenSet:makeTokens(),encryptionKey:key,allowedScopes,requiredScopes,cryptoApi:webcrypto,now});
  assert.equal(await revokeSocialTokenConnection({db,connectionId:saved.connectionId,ownerId:"admin",now:now+1000}),true);
  assert.equal(db.rows.get(saved.connectionId).encrypted_payload_json,"");
  assert.equal(await readSocialTokenConnection({db,connectionId:saved.connectionId,ownerId:"admin",encryptionKey:key,cryptoApi:webcrypto}),null);
});

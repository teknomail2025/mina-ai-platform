const ALPHABET = "ABCDEFGHIJKLMNOPQRSTUVWXYZ234567";
function base32(bytes) {
  let bits=0, value=0, out="";
  for (const byte of bytes) { value=(value<<8)|byte; bits+=8; while(bits>=5){out+=ALPHABET[(value>>>(bits-5))&31];bits-=5;} }
  if(bits) out+=ALPHABET[(value<<(5-bits))&31];
  return out;
}
function decodeBase32(input) {
  const text=String(input||"").toUpperCase().replace(/[=\s-]/g,"");
  if(!text||/[^A-Z2-7]/.test(text)) throw new Error("Invalid base32 secret");
  let bits=0,value=0; const out=[];
  for(const ch of text){value=(value<<5)|ALPHABET.indexOf(ch);bits+=5;if(bits>=8){out.push((value>>>(bits-8))&255);bits-=8;}}
  return new Uint8Array(out);
}
function constantTimeEqual(a,b){if(a.length!==b.length)return false;let diff=0;for(let i=0;i<a.length;i++)diff|=a[i]^b[i];return diff===0;}
export function generateTotpSecret(cryptoImpl=globalThis.crypto){
  if(!cryptoImpl?.getRandomValues)throw new Error("Secure random generator unavailable");
  const bytes=new Uint8Array(20);cryptoImpl.getRandomValues(bytes);return base32(bytes);
}
export async function createTotpCode(secret,step,{cryptoImpl=globalThis.crypto,digits=6}={}){
  if(!Number.isSafeInteger(step)||step<0)throw new Error("Invalid TOTP step");
  if(![6,8].includes(digits))throw new Error("Invalid TOTP digits");
  const keyBytes=decodeBase32(secret);if(keyBytes.length<16)throw new Error("TOTP secret too short");
  const counter=new Uint8Array(8);let n=step;
  for(let i=7;i>=0;i--){counter[i]=n&255;n=Math.floor(n/256);}
  const key=await cryptoImpl.subtle.importKey("raw",keyBytes,{name:"HMAC",hash:"SHA-1"},false,["sign"]);
  const mac=new Uint8Array(await cryptoImpl.subtle.sign("HMAC",key,counter));
  const offset=mac[mac.length-1]&15;
  const binary=((mac[offset]&127)<<24)|((mac[offset+1]&255)<<16)|((mac[offset+2]&255)<<8)|(mac[offset+3]&255);
  return String(binary%(10**digits)).padStart(digits,"0");
}
export async function verifyTotp(secret,code,{now=Date.now(),lastAcceptedStep=-1,window=1,periodSeconds=30,cryptoImpl=globalThis.crypto,digits=6}={}){
  if(String(code||"").length!==digits||!/^[0-9]+$/.test(String(code||""))||![6,8].includes(digits)||!Number.isFinite(now)||!Number.isInteger(window)||window<0||window>1||!Number.isInteger(periodSeconds)||periodSeconds<15||periodSeconds>120)return {valid:false,matchedStep:null};
  const current=Math.floor(now/1000/periodSeconds);
  for(let delta=-window;delta<=window;delta++){const step=current+delta;if(step<0||step<=lastAcceptedStep)continue;const expected=await createTotpCode(secret,step,{cryptoImpl,digits});if(constantTimeEqual(new TextEncoder().encode(expected),new TextEncoder().encode(String(code))))return {valid:true,matchedStep:step};}
  return {valid:false,matchedStep:null};
}
export function generateRecoveryCodes(cryptoImpl=globalThis.crypto,count=10){
  if(!cryptoImpl?.getRandomValues||!Number.isInteger(count)||count<5||count>20)throw new Error("Invalid recovery-code request");
  return Array.from({length:count},()=>{const bytes=new Uint8Array(8);cryptoImpl.getRandomValues(bytes);return Array.from(bytes,b=>b.toString(16).padStart(2,"0")).join("").toUpperCase();});
}
export async function hashRecoveryCode(code,cryptoImpl=globalThis.crypto){
  const normalized=String(code||"").replace(/[^a-f0-9]/gi,"").toUpperCase();if(!/^[A-F0-9]{16}$/.test(normalized))throw new Error("Invalid recovery code");
  const digest=await cryptoImpl.subtle.digest("SHA-256",new TextEncoder().encode(normalized));return Array.from(new Uint8Array(digest),b=>b.toString(16).padStart(2,"0")).join("");
}

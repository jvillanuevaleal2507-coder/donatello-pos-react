// Node >=20, no dependencies. Credentials are supplied by the operator's secure runtime,
// never in command arguments or committed files. This client has no update/delete methods.
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { pathToFileURL } from 'node:url';

const base = 'https://lotgmhfqzthhhadavwlu.supabase.co';
const bucket = 'atlas-product-images';
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
export function imageKind(bytes) {
  if (bytes.length >= 3 && bytes[0]===0xff && bytes[1]===0xd8 && bytes[2]===0xff) return ['jpg','image/jpeg'];
  if (bytes.length >= 8 && bytes.subarray(0,8).equals(Buffer.from([137,80,78,71,13,10,26,10]))) return ['png','image/png'];
  if (bytes.length >= 12 && bytes.toString('ascii',0,4)==='RIFF' && bytes.toString('ascii',8,12)==='WEBP') return ['webp','image/webp'];
  throw Error('JPEG, PNG or WEBP required');
}
const digest = data => createHash('sha256').update(data).digest('hex');
export function validateInput(p) {
  if (!p || typeof p!=='object' || Array.isArray(p)) throw Error('Expected capture object');
  const allowed=['requestId','name','category','costMxn','targetNet','approvedPublicPrice','stock','files'];
  if (Object.keys(p).some(k=>!allowed.includes(k))) throw Error('Unknown capture field');
  if (!uuid.test(p.requestId||'')) throw Error('Stable lowercase UUID required');
  if (typeof p.name!=='string'||!p.name.trim()||p.name.trim().length>180 ||
      typeof p.category!=='string'||!p.category.trim()||p.category.trim().length>100) throw Error('Invalid name/category');
  const money=(n,max)=>typeof n==='number'&&Number.isFinite(n)&&n>=0.01&&n<=max&&Math.abs(n*100-Math.round(n*100))<1e-6;
  if(!money(p.costMxn,1000000)||!money(p.targetNet,1000000)||!money(p.approvedPublicPrice,2000000)||
     Math.round(p.targetNet*100)*2<Math.round(p.costMxn*100)*3||!Number.isInteger(p.stock)||p.stock<1||p.stock>1000) throw Error('Invalid amounts, stock or markup');
  if(!Array.isArray(p.files)||p.files.length>4||p.files.some(f=>typeof f!=='string'||!f)) throw Error('Provide 0 to 4 local photo paths');
  return p;
}
async function session() {
  const key=process.env.ATLAS_SUPABASE_PUBLISHABLE_KEY;
  let token=process.env.ATLAS_CAPTURE_ACCESS_TOKEN;
  if(!key || key.startsWith('sb_secret_')) throw Error('A publishable key is required, never a secret key');
  if (!token) {
    const email=process.env.ATLAS_CAPTURE_EMAIL, password=process.env.ATLAS_CAPTURE_PASSWORD;
    if(!email||!password) throw Error('Provide scoped Auth credentials in secure runtime');
    const response=await fetch(base+'/auth/v1/token?grant_type=password',{method:'POST',headers:{apikey:key,'Content-Type':'application/json'},body:JSON.stringify({email,password}),signal:AbortSignal.timeout(15000)});
    const data=await response.json();
    if(!response.ok||!data.access_token) throw Error('Scoped login failed');
    token=data.access_token;
  }
  const headers={apikey:key,Authorization:'Bearer '+token};
  const response=await fetch(base+'/auth/v1/user',{headers,signal:AbortSignal.timeout(15000)});
  const user=await response.json();
  if(!response.ok||!uuid.test(user.id||'')) throw Error('Invalid scoped session');
  return {headers, uid:user.id};
}
async function rpc(s,name,body) {
  const response=await fetch(base+'/rest/v1/rpc/'+name,{method:'POST',headers:{...s.headers,'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(30000)});
  const data=await response.json();
  if(!response.ok) throw Error(data.message||'Capture RPC rejected');
  return data;
}
async function upload(s,path,bytes,mime) {
  const url=base+'/storage/v1/object/'+bucket+'/'+path;
  const response=await fetch(url,{method:'POST',headers:{...s.headers,'Content-Type':mime,'x-upsert':'false','Cache-Control':'3600'},body:bytes,signal:AbortSignal.timeout(30000)});
  if(response.ok) return;
  // A previous attempt may have saved the photo. Never overwrite it.
  const existing=await fetch(base+'/storage/v1/object/public/'+bucket+'/'+path,{signal:AbortSignal.timeout(30000)});
  if(existing.ok && digest(Buffer.from(await existing.arrayBuffer()))===digest(bytes)) return;
  throw Error('Photo upload failed or path contains different bytes');
}
async function main() {
  const [command,arg]=process.argv.slice(2);
  if(!['quote','capture'].includes(command)||!arg) throw Error('Usage: node scripts/atlas-capture.mjs quote <target-net-MXN> | capture <input.json>');
  const s=await session();
  if(command==='quote') {
    const price=await rpc(s,'atlas_capture_quote',{p_target_net:Number(arg)});
    console.log(JSON.stringify({approvedPublicPrice:price})); return;
  }
  const p=validateInput(JSON.parse(await readFile(arg,'utf8')));
  const files=await Promise.all(p.files.map(async (f,i)=>{
    const bytes=await readFile(f); if(bytes.length>5*1024*1024) throw Error('Maximum photo size is 5 MiB');
    const [ext,mime]=imageKind(bytes);
    return {bytes,mime,path:'atlas/'+s.uid+'/'+p.requestId+'/'+(i+1)+'.'+ext};
  }));
  const body={p_request_id:p.requestId,p_name:p.name,p_category:p.category,p_cost_mxn:p.costMxn,p_target_net:p.targetNet,p_approved_public_price:p.approvedPublicPrice,p_stock:p.stock,p_images:files.map(f=>f.path)};
  // Check/replay before uploading; if it already committed, returns the same receipt.
  if(!files.length) { console.log(JSON.stringify(await rpc(s,'atlas_capture_register',body))); return; }
  const price=await rpc(s,'atlas_capture_quote',{p_target_net:p.targetNet});
  if(Number(price)!==p.approvedPublicPrice) throw Error('Price changed; get a fresh quote and approval');
  for(const f of files) await upload(s,f.path,f.bytes,f.mime);
  console.log(JSON.stringify(await rpc(s,'atlas_capture_register',body)));
}
if(process.argv[1] && import.meta.url===pathToFileURL(process.argv[1]).href) main().catch(e=>{console.error(e.message);process.exitCode=1;});

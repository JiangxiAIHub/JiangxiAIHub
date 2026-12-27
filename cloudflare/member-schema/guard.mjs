import {createHmac, createHash, randomBytes, timingSafeEqual} from 'node:crypto';
import {digest, SESSION_SECONDS} from '../../apps/api/src/auth/store.mjs';
import {isAdminUser} from '../../apps/api/src/auth/roles.mjs';

export const ORIGIN='https://jiangxiai.d1v.ai';
export const PATH='/api/admin/ops/member-schema-v1';
export const PLAN='f493f83d7340a8aaa4dc10f8ca5b4a09ce6cfac85a4189a5d375e0740c54481e';
const STOP=Date.parse('2026-12-27T12:00:00Z')/1000;
const AUDIT='member-schema-v1-f493f83d7340';
const BASE=['auth_users','private_member_profiles','admin_member_reviews','admin_audit','editorial_revision'];
const TABLES=['private_member_submissions','private_member_profile_preferences'];
const INDICES=['member_submission_owner_time','member_submission_queue'];
const HEADERS={'Cache-Control':'private, no-store','Vary':'Cookie','X-Content-Type-Options':'nosniff','Referrer-Policy':'no-referrer','X-Frame-Options':'DENY'};
const res=(status,obj)=>Response.json(obj,{status,headers:HEADERS});
class Stop extends Error {constructor(status,code){super(code);this.status=status;}}
const stop=(s,c)=>{throw new Stop(s,c)};
const session=(r)=>{
  const cookie=r.headers.get('cookie')||'';
  const all=cookie.split(';').map(x=>x.trim()).filter(x=>x.startsWith('__Host-jx_session='));
  const t=all.length===1 && all[0].slice('__Host-jx_session='.length);
  if(!t || !/^[A-Za-z0-9_-]{43}$/.test(t))stop(401,'login_required');
  return digest(t);
};
const sign=(secret,data,key,user)=>createHmac('sha256',secret).update(JSON.stringify(['jx/fixed-migration/v1',PLAN,key,user,data])).digest('base64url');
function mint(secret,key,user,now){
  const payload=Buffer.from(JSON.stringify([now+180,randomBytes(16).toString('hex')])).toString('base64url');
  return payload+'.'+sign(secret,payload,key,user);
}
function validate(secret,key,user,token,now){
  if(typeof token!=='string'||token.length>768)return false;
  const [payload,mac,...rest]=token.split('.');
  if(rest.length||!/^[a-zA-Z0-9_-]+$/.test(payload)||!/^[a-zA-Z0-9_-]{43}$/.test(mac||''))return false;
  if(!timingSafeEqual(Buffer.from(mac),Buffer.from(sign(secret,payload,key,user))))return false;
  try{
    const [exp,nonce]=JSON.parse(Buffer.from(payload,'base64url').toString());
    return Number.isInteger(exp)&&exp>now&&exp<=now+180&&/^[a-f0-9]{32}$/.test(nonce);
  }catch{return false}
}
async function authorized(tx,key,now){
  // Row locks serialize role revocation/logout against the actual DDL transaction.
  const u=await tx.prepare('SELECT u.id,u.role,u.email,s.expires FROM public.auth_sessions s INNER JOIN public.auth_users u ON u.id=s.user_id WHERE s.key_hash=? AND s.expires>? FOR SHARE OF u,s').get(key,now);
  if(!u)stop(401,'login_required');if(!isAdminUser(u))stop(403,'admin_required');
  if(Number(u.expires)-SESSION_SECONDS<now-1800 || Number(u.expires)-SESSION_SECONDS>now+60)stop(403,'fresh_login_required');
  return u.id;
}
async function relations(tx,names){
  const out=[];
  for(const n of names)out.push((await tx.prepare("SELECT c.relkind FROM pg_catalog.pg_class c JOIN pg_catalog.pg_namespace s ON s.oid=c.relnamespace WHERE s.nspname='public' AND c.relname=?").get(n))?.relkind||null);
  return out;
}
async function verify(tx){
  const defs=await tx.prepare("SELECT indexname,indexdef FROM pg_catalog.pg_indexes WHERE schemaname='public' AND tablename='private_member_submissions' AND indexname IN (?,?) ORDER BY indexname").all(...INDICES);
  if(defs.length!==2||!defs[0].indexdef.endsWith(' (author_id, created_at, id)')||!defs[1].indexdef.endsWith(' (status, created_at, id)'))stop(409,'index_mismatch');
  for(const [i,table] of TABLES.entries()){
    for(const p of ['SELECT','INSERT','UPDATE'])if(!(await tx.prepare('SELECT pg_catalog.has_table_privilege(current_user,?,?) AS ok').get('public.'+table,p))?.ok)stop(409,'privilege_mismatch');
    const cs=await tx.prepare("SELECT c.contype AS k,c.convalidated AS valid,CASE WHEN c.contype='f' THEN c.confrelid=pg_catalog.to_regclass('public.auth_users') ELSE TRUE END AS ref_ok FROM pg_catalog.pg_constraint c WHERE c.conrelid=pg_catalog.to_regclass(?) AND c.contype IN ('p','u','f','c')").all('public.'+table);
    if(cs.some(c=>!c.valid||!c.ref_ok)||cs.map(c=>c.k).sort().join('')!==(i===0?'ccccfpu':'cccfpu'))stop(409,'constraint_mismatch');
  }
  await tx.prepare('SELECT id,author_id,request_id,payload_digest,kind,title,city,event_date,summary,status,revision,created_at,reviewed_at FROM public.private_member_submissions LIMIT 0').all();
  await tx.prepare('SELECT user_id,revision,avatar_preset,visibility_json,public_id,publication_review_revision,updated_at FROM public.private_member_profile_preferences LIMIT 0').all();
}
const html=()=>{
  const nonce=randomBytes(16).toString('base64');
  return new Response(`<!doctype html><html lang="zh-CN"><meta charset="utf-8"><title>会员数据表迁移</title><h1>会员数据表迁移</h1><p>先核对 2 张私有表和 2 个索引；不修改已有会员或内容。只有预览通过后才能执行。</p><button id="preview">预览固定迁移</button><p><label>核对后输入「确认迁移」 <input id="confirm" autocomplete="off"></label></p><button disabled id="apply">执行固定迁移</button><p id="result" role="status"></p><script nonce="${nonce}">const plan='${PLAN}', q=id=>document.getElementById(id);let token='';async function step(action){q('apply').disabled=true;const body=action==='preview'?{action}:{action,plan,confirm:q('confirm').value,challenge:token};try{const r=await fetch(location.pathname,{method:'POST',credentials:'same-origin',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}),j=await r.json();if(!r.ok)throw Error(j.error||r.status);token=j.challenge||'';q('result').textContent=j.state==='ready'?'已验证两张私有表、索引和运行权限。':'待执行：新增 private_member_submissions、private_member_profile_preferences 及两个索引。不回填资料。';}catch(e){token='';q('result').textContent='未执行或未确认：'+e.message}toggle()}function toggle(){q('apply').disabled=!token||q('confirm').value!=='确认迁移'}q('preview').onclick=()=>step('preview');q('confirm').oninput=toggle;q('apply').onclick=()=>step('apply');</script></html>`,{headers:{...HEADERS,'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; script-src 'nonce-"+nonce+"'; connect-src 'self'; base-uri 'none'; frame-ancestors 'none'; form-action 'none'"}});
};
export function operatorRoute({openDatabase,sql,clock=()=>Math.floor(Date.now()/1000)}){
  return async function(request,env){
    let db;
    try{
      const u=new URL(request.url);
      if(u.href!==ORIGIN+PATH || env.PUBLIC_ORIGIN!==ORIGIN || clock()>=STOP)stop(404,'not_found');
      if(!['GET','POST'].includes(request.method))stop(405,'method_not_allowed');
      const k=session(request); let input;
      if(request.method==='POST'){
        if(request.headers.get('Origin')!==ORIGIN)stop(403,'origin_not_allowed');
        if(request.headers.get('Content-Type')?.toLowerCase()!=='application/json')stop(415,'json_required');
        const len=request.headers.get('Content-Length');
        if(len!==null&&(!/^\d{1,4}$/.test(len)||Number(len)>1024))stop(413,'invalid_length');
        const reader=request.body?.getReader();if(!reader)stop(400,'missing_body');
        const chunks=[];let count=0;
        try{while(true){const {done,value}=await reader.read();if(done)break;count+=value.length;
          if(count>1024){await reader.cancel();stop(413,'invalid_length')}chunks.push(value)}}
        finally{reader.releaseLock()}
        if(len!==null&&count!==Number(len))stop(400,'invalid_length');
        try{input=JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)))}catch{stop(400,'invalid_json')}
        if(!input||Array.isArray(input)||typeof input!=='object'||!['preview','apply'].includes(input.action))stop(422,'invalid_request');
        const expected=input.action==='preview'?'action':'action,challenge,confirm,plan';
        if(Object.keys(input).sort().join(',')!==expected)stop(422,'invalid_request');
      }
      if(typeof env.AUTH_SECRET!=='string'||Buffer.byteLength(env.AUTH_SECRET)<32||createHash('sha256').update(sql).digest('hex')!==PLAN)stop(503,'invalid_plan');
      db=await openDatabase(env);
      const out=await db.transaction(async tx=>{
        await tx.exec("SET LOCAL lock_timeout='3s'");await tx.exec("SET LOCAL statement_timeout='15s'");
        const now=clock();
        const id=await authorized(tx,k,now);
        if(!input)return {page:true};
        await tx.lock('jx:fixed-schema:'+PLAN);
        await tx.exec('SET LOCAL search_path=public, pg_catalog');
        if((await relations(tx,BASE)).some(x=>x!=='r'))stop(409,'unexpected_database');
        const marker=await tx.prepare('SELECT next_revision FROM public.admin_audit WHERE audit_id=?').get(AUDIT);
        const rels=await relations(tx,[...TABLES,...INDICES]);
        if(marker){
          if(marker.next_revision!==PLAN||rels.join(',')!=='r,r,i,i')stop(409,'unexpected_schema');
          await verify(tx);
          return {state:'ready',plan:PLAN};
        }
        if(rels.some(Boolean))stop(409,'unexpected_existing_objects');
        if(!(await tx.prepare("SELECT pg_catalog.has_schema_privilege(current_user,'public','CREATE') AS ok").get())?.ok)stop(403,'ddl_privilege_missing');
        if(input.action==='preview')return {state:'pending',plan:PLAN,challenge:mint(env.AUTH_SECRET,k,id,now)};
        if(input.plan!==PLAN||input.confirm!=='确认迁移'||!validate(env.AUTH_SECRET,k,id,input.challenge,now))stop(409,'confirmation_required');
        await tx.exec(sql);await verify(tx);
        await tx.prepare('INSERT INTO public.admin_audit(audit_id,actor_id,action,target,prior_revision,next_revision,changes_json,created_at) VALUES(?,?,?,?,?,?,?,?)').run(AUDIT,id,'fixed_schema_migration','member_workspace_v1',null,PLAN,'{"tables":2,"indexes":2}',new Date(now*1000).toISOString());
        return {state:'ready',plan:PLAN};
      });
      return out.page?html():res(200,out);
    }catch(e){return e instanceof Stop?res(e.status,{error:e.message}):res(503,{error:'migration_unavailable'});}
    finally{if(db)try{await db.close()}catch{}}
  };
}

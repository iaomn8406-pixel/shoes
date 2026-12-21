// Mohamed Reda Sneakers — zero-dependency backend (Node built-ins only)
// Run: node server.js  -> http://localhost:3000
// Env (see .env.example): PORT, ADMIN_EMAIL, ADMIN_PASSWORD_HASH, RESEND_API_KEY,
// ORDER_EMAIL_TO, ORDER_EMAIL_FROM, VENDOOR_BASE_URL, VENDOOR_EMAIL, VENDOOR_PASSWORD, VENDOOR_API_TOKEN
const http=require('http'),fs=require('fs'),path=require('path'),crypto=require('crypto'),zlib=require('zlib');
const ROOT=__dirname,PORT=process.env.PORT||3000;let DBF=path.join(ROOT,'data','db.json');
const SEED=require('./seed.js');let RTY11_IMG={};try{RTY11_IMG=require('./rty11-images.js')}catch(e){}let INDEX_HTML='';try{INDEX_HTML=require('./index-html.js')}catch(e){}
if(process.env.VERCEL){try{const t='/tmp/shoes-db.json';if(!fs.existsSync(t)&&fs.existsSync(DBF))fs.copyFileSync(DBF,t);if(fs.existsSync(t))DBF=t}catch(e){}}
const MIME={'.html':'text/html; charset=utf-8','.js':'text/javascript','.css':'text/css','.json':'application/json','.png':'image/png','.jpg':'image/jpeg','.webp':'image/webp','.svg':'image/svg+xml','.ico':'image/x-icon','.md':'text/plain; charset=utf-8'};
function seedDb(){return{admin:{email:process.env.ADMIN_EMAIL||'',passwordHash:process.env.ADMIN_PASSWORD_HASH||''},products:JSON.parse(JSON.stringify(SEED.products)),users:[],orders:[],carts:[],events:[],outbox:[],messages:[],newsletter:[],shipping:SEED.shipping,defaultShipping:SEED.defaultShipping,freeShippingOver:SEED.freeShippingOver,freeShippingEnabled:!!SEED.freeShippingEnabled}}
let db;try{db=JSON.parse(fs.readFileSync(DBF,'utf8'));if(!db.products||!db.products.length)throw new Error('empty')}catch(e){db=seedDb()}
for(const k of['users','orders','carts','events','outbox','messages','newsletter'])if(!Array.isArray(db[k]))db[k]=[];
if(!db.shipping)db.shipping=SEED.shipping;if(db.freeShippingOver==null)db.freeShippingOver=SEED.freeShippingOver;if(db.freeShippingEnabled==null)db.freeShippingEnabled=false;
const save=()=>{try{fs.mkdirSync(path.dirname(DBF),{recursive:true});const t=DBF+'.tmp';fs.writeFileSync(t,JSON.stringify(db,null,2));fs.renameSync(t,DBF)}catch(e){console.error('save failed (set Supabase env for persistence)',e.message)}};
// Prompt theme per colourway name: fill missing/invalid themes (e.g. admin or
// Supabase rows created without one) so no colourway falls back to a wrong
// stage colour. A valid theme already in the data always wins.
const THEME_BY_COLOUR={Black:'Panda','Black-White':'Panda','Black-Grey':'Panda',White:'Glacier',Beige:'Sandstone',Grey:'Glacier',Gray:'Glacier',Navy:'Navy',Burgundy:'Burgundy',Blue:'Aqua','Light Blue':'Aqua',Pink:'Rose',Red:'Coral',Orange:'Ember',Olive:'Olive',Purple:'Lavender',Lavender:'Lavender',Brown:'Sandstone',Green:'Olive'};
const VALID_THEMES=new Set(['Glacier','Aqua','Olive','Volt','Sandstone','Ember','Coral','Rose','Burgundy','Lavender','Navy','Panda']);
const withThemes=products=>products.map(p=>({...p,colours:(p.colours||[]).map(c=>({...c,theme:VALID_THEMES.has(c.theme)?c.theme:(THEME_BY_COLOUR[c.name]||'Panda')}))}));
// Supabase persistence: products written/read here when env set, so imports
// survive serverless instances (the /tmp JSON db does not). Seed upserted on
// first load when the table is empty; failures are reported, never silent.
const sbEnv=()=>({url:(process.env.SUPABASE_URL||'').replace(/\/$/,''),key:process.env.SUPABASE_SERVICE_ROLE_KEY||''});
const sbOn=()=>{const e=sbEnv();return !!(e.url&&e.key)};
let sbError='';
async function sbFetch(path,opts={}){const{url,key}=sbEnv();
 const r=await fetch(url+'/rest/v1/'+path,{...opts,headers:{apikey:key,Authorization:'Bearer '+key,'Content-Type':'application/json',Prefer:'return=representation',...(opts.headers||{})}});
 const t=await r.text();let j=null;try{j=JSON.parse(t)}catch{}
 if(!r.ok)throw new Error('Supabase '+r.status+': '+String((j&&(j.message||j.hint))||t).slice(0,180));
 return j}
function shortNameOf(name){const n=String(name||'').trim();
 const code=n.match(/[A-Za-z]{1,6}\d{1,4}[A-Za-z]?/);
 const latin=n.replace(/[^A-Za-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
 if(/[\u0600-\u06FF]/.test(n))return code?code[0].toUpperCase():(latin||'SNEAKERS');
 return n.length>26?n.split(' ').slice(0,3).join(' '):n}
const sbRow=p=>({slug:p.id,vendoor_id:p.vendoorId||null,name:p.name,price:p.price,compare_at_price:p.compareAtPrice||null,
 stock:p.stock??50,active:p.active!==false,category:p.category||'Sneakers',sizes:p.sizes||[],fit:p.fit||'',
 description:p.description||'',colours:p.colours||[],sort_order:p.sortOrder||0,updated_at:new Date().toISOString()});
const sbProd=r=>{const colours=(r.colours||[]).filter(c=>c&&!c._meta);
 const meta=((r.colours||[]).find(c=>c&&c._meta)||{})._meta||{};
 return{id:r.slug,vendoorId:r.vendoor_id,name:r.name,shortName:shortNameOf(r.name),price:+r.price,stock:r.stock,active:r.active,
 category:r.category,sizes:r.sizes||[],fit:r.fit||'',description:r.description||'',colours,
 compareAtPrice:(r.compare_at_price??meta.compare_at_price)?+(r.compare_at_price??meta.compare_at_price):null}};
// Older Supabase tables may lack newer columns (e.g. compare_at_price added
// after the table was created). PostgREST then 400s the whole upsert, so on
// "Could not find the 'x' column" strip that field and retry; meaningful
// stripped values are stashed in the colours jsonb as {_meta:{...}} and
// restored by sbProd, so imports/discounts work before the migration runs.
async function sbUpsert(products){if(!sbOn()||!products.length)return{ok:false,skipped:true};
 let rows=products.map(sbRow);const stripped=new Set();
 for(let attempt=0;attempt<12;attempt++){
  try{await sbFetch('products?on_conflict=slug',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},
    body:JSON.stringify(rows)});sbError='';return{ok:true,...(stripped.size?{stripped:[...stripped]}:{})}}
  catch(e){const msg=String(e.message||e);
   const m=msg.match(/Could not find the '([a-zA-Z0-9_]+)' column/)||msg.match(/column "?([a-zA-Z0-9_]+)"? of relation/);
   if(!m||stripped.has(m[1])||!rows.some(r=>m[1] in r)){sbError=msg;return{ok:false,error:sbError}}
   const col=m[1];stripped.add(col);
   rows=rows.map(r=>{const{ [col]:val,...rest}=r;
    if(col==='compare_at_price'&&val!=null&&Array.isArray(rest.colours))
     rest.colours=[...rest.colours.filter(c=>!(c&&c._meta)),{_meta:{compare_at_price:val}}];
    return rest})}}
 sbError='Supabase upsert failed after stripping unknown columns';return{ok:false,error:sbError}}
async function sbDelete(id){if(!sbOn())return{ok:false,skipped:true};
 try{await sbFetch('products?slug=eq.'+encodeURIComponent(id),{method:'DELETE',headers:{Prefer:'return=minimal'}});
  sbError='';return{ok:true}}catch(e){sbError=String(e.message||e);return{ok:false,error:sbError}}}
async function sbProducts(){if(!sbOn())return null;
 const list=async()=>{try{return await sbFetch('products?select=*&order=sort_order,created_at')}
   catch(e){if(/sort_order|created_at/.test(String(e.message||e)))return sbFetch('products?select=*');throw e}};
 try{let rows=await list();
  if(!rows.length){const seed=SEED.products.map((p,i)=>({...p,sortOrder:i}));
    const up=await sbUpsert(seed);
    if(up.ok)rows=await list();
    else return{products:[],error:sbError}}
  sbError='';return{products:rows.map(sbProd)}}
 catch(e){sbError=String(e.message||e);return{products:null,error:sbError}}}

// RTY11 (Vendoor 6490) was imported with one colour and the whole stacked
// photo. Its photo actually shows 4 colourways (beige/black/burgundy/olive);
// replace with per-colour transparent cutouts + simple description, and
// persist back to Supabase so admin/store stay fixed.
const RTY11_COLOURS=[
 {name:'Beige',colourAr:'بيج',theme:'Sandstone',img:'beige'},
 {name:'Black',colourAr:'اسود',theme:'Panda',img:'black'},
 {name:'Brown',colourAr:'بني',theme:'Burgundy',img:'burgundy'},
 {name:'Olive',colourAr:'زيتي',theme:'Olive',img:'olive'}];
let rty11Persisted=false;
function fixRty11(products){
 let changed=null;
 for(const p of products){
  if(p.vendoorId!==6490&&!/RTY11/i.test(p.name||''))continue;
  const ok=(p.colours||[]).length===4&&p.colours.every(c=>String(c.image||'').startsWith('data:image/webp')&&c.image.length>20000)&&JSON.stringify(p.sizes)==='[37,38,39,40,41]'&&p.colours.some(c=>c.name==='Brown');
  if(ok&&p.description&&p.description.length<90)continue;
  p.shortName='RTY11';p.category='Clogs';
  p.description='Comfort clogs with buckle strap and cork-style sole.';
  p.fit='True to size';p.sizes=[37,38,39,40,41]; // exact Vendoor RTY11 sizes
  p.colours=RTY11_COLOURS.map(c=>({name:c.name,colourAr:c.colourAr,theme:c.theme,sizes:p.sizes,image:RTY11_IMG[c.img]||''}));
  changed=p;
 }
 return changed}
// Merge: local/seed base, Supabase wins per slug/vendoorId, Supabase-only added.
async function mergedProducts(){const base=db.products.map(p=>({...p}));
 const sb=await sbProducts();
 if(!sb){fixRty11(base);return{products:base,persistence:'local',error:''}}
 if(!sb.products){fixRty11(base);return{products:base,persistence:'supabase-error',error:sb.error||sbError}}
 const out=[...base];
 for(const sp of sb.products){const i=out.findIndex(x=>x.id===sp.id||(sp.vendoorId&&x.vendoorId===sp.vendoorId));
   if(i>=0)out[i]={...out[i],...sp};else out.push(sp)}
 const fixed=fixRty11(out);
 if(fixed&&!rty11Persisted){rty11Persisted=true;sbUpsert([fixed]).catch(()=>{})}
 return{products:out,persistence:'supabase',error:''}}
async function supabaseCatalog(){const m=await mergedProducts();
 let shipping=db.shipping;
 if(sbOn()){try{const srows=await sbFetch('shipping_rates?select=*');
   if(srows.length)shipping=srows.map(r=>({governorate:r.governorate,cost:+r.cost}))}catch{}}
 return{products:withThemes(m.products.filter(x=>x.active).map(p=>({...p,shortName:p.shortName||shortNameOf(p.name)}))),shipping,freeOver:db.freeShippingOver,
  freeShippingEnabled:!!db.freeShippingEnabled,source:m.persistence,persistenceError:m.error||''}}

// Orders persist to Supabase too (serverless /tmp JSON loses them between
// instances, which also broke Re-forward). Full order kept in items jsonb
// as {_order:...} alongside line items; status 'new' maps to DB 'pending'.
async function sbOrderUpsert(o){if(!sbOn())return{ok:false,skipped:true};
 try{await sbFetch('orders?on_conflict=code',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},
  body:JSON.stringify([{code:o.code,customer_name:o.customer.name,customer_email:o.customer.email||null,
   customer_phone:o.customer.phone,governorate:o.customer.governorate,area:o.customer.area||'',address:o.customer.address,
   items:[...o.items,{_order:{id:o.id,userId:o.userId,customer:o.customer,vendoor:o.vendoor,history:o.history,createdAt:o.createdAt}}],
   subtotal:o.subtotal,shipping_cost:o.shipping,total:o.total,
   status:o.status==='new'?'pending':o.status,
   vendoor_status:o.vendoor&&o.vendoor.forwarded?'sent':'pending',
   vendoor_order_id:o.vendoor&&o.vendoor.ref?String(o.vendoor.ref):null,
   idempotency_key:o.idempotencyKey||null,updated_at:new Date().toISOString()}])});
  return{ok:true}}catch(e){return{ok:false,error:String(e.message||e)}}}
async function sbOrders(){if(!sbOn())return[];
 try{const rows=await sbFetch('orders?select=*&order=created_at.desc&limit=200');
  return rows.map(r=>{const meta=((r.items||[]).find(i=>i&&i._order)||{})._order||{};
   return{id:meta.id||r.code,code:r.code,userId:meta.userId||null,
    customer:meta.customer||{name:r.customer_name,email:r.customer_email,phone:r.customer_phone,governorate:r.governorate,area:r.area,address:r.address},
    items:(r.items||[]).filter(i=>i&&!i._order),subtotal:+r.subtotal,shipping:+r.shipping_cost,total:+r.total,
    status:r.status==='pending'?'new':r.status,
    vendoor:meta.vendoor||{forwarded:r.vendoor_status==='sent',ref:r.vendoor_order_id,reason:r.vendoor_status==='sent'?'':'not sent'},
    history:meta.history||[],createdAt:meta.createdAt||r.created_at,idempotencyKey:r.idempotency_key}})}
 catch(e){return[]}}
async function mergedOrders(){const sb=await sbOrders();const out=[...db.orders];
 for(const o of sb)if(!out.some(x=>x.code===o.code))out.push(o);
 out.sort((a,b)=>String(b.createdAt).localeCompare(String(a.createdAt)));return out}
async function sbOrderDelete(code){if(!sbOn())return{ok:false,skipped:true};
 try{await sbFetch('orders?code=eq.'+encodeURIComponent(code),{method:'DELETE',headers:{Prefer:'return=minimal'}});
  return{ok:true}}catch(e){return{ok:false,error:String(e.message||e)}}}

// Customers/carts persist to Supabase (serverless JSON lost registrations
// between instances: register in one browser, login not found in another).
async function sbCustomerByEmail(email){if(!sbOn())return null;
 try{const rows=await sbFetch('customers?select=*&email=eq.'+encodeURIComponent(email)+'&limit=1');
  if(!rows.length)return null;const r=rows[0];
  return{id:r.id,name:r.name,email:r.email,phone:r.phone||'',pass:r.password_hash}}catch(e){return null}}
async function sbCustomerUpsert(u){if(!sbOn())return{ok:false,skipped:true};
 try{const rows=await sbFetch('customers?on_conflict=email',{method:'POST',
  body:JSON.stringify([{name:u.name,email:u.email,phone:u.phone||'',password_hash:u.pass}])});
  return{ok:true,customer:rows&&rows[0]}}catch(e){return{ok:false,error:String(e.message||e)}}}
async function sbCustomers(){if(!sbOn())return[];
 try{const rows=await sbFetch('customers?select=*&order=created_at.desc&limit=500');
  return rows.map(r=>({id:r.id,name:r.name,email:r.email,phone:r.phone||''}))}catch(e){return[]}}
async function findUser(email){let u=db.users.find(x=>x.email===email);
 if(!u){u=await sbCustomerByEmail(email);if(u)db.users.push(u)}return u}
async function sbCartUpsert(c){if(!sbOn())return;
 try{await sbFetch('carts?on_conflict=session_key',{method:'POST',headers:{Prefer:'resolution=merge-duplicates,return=minimal'},
  body:JSON.stringify([{session_key:c.key,email:c.email||null,items:c.items,total:c.total,reminded:!!c.reminded,updated_at:new Date().toISOString()}])})}catch(e){}}
async function mergedCarts(){let out=db.carts.filter(c=>c.items.length);
 if(sbOn()){try{const rows=await sbFetch('carts?select=*&order=updated_at.desc&limit=200');
  for(const r of rows){const items=Array.isArray(r.items)?r.items:[];
   if(items.length&&!out.some(c=>c.key===r.session_key))
    out.push({key:r.session_key,email:r.email,items,total:+r.total,updatedAt:r.updated_at,reminded:r.reminded})}}catch(e){}}
 return out}
const uid=()=>crypto.randomBytes(8).toString('hex');
const hashPw=(pw,salt=crypto.randomBytes(16).toString('hex'))=>salt+':'+crypto.scryptSync(pw,salt,64).toString('hex');
const checkPw=(pw,stored)=>{try{const[s,h]=stored.split(':');return crypto.timingSafeEqual(Buffer.from(h,'hex'),crypto.scryptSync(pw,s,64))}catch{return false}};
// Stateless signed session cookie: in-memory sessions die between serverless
// instances, which logged the admin out on refresh. HMAC token persists.
const SESSION_SECRET=process.env.SESSION_SECRET||process.env.ADMIN_PASSWORD_HASH||(db.admin&&db.admin.passwordHash)||'snk-dev-secret';
const b64u=b=>Buffer.from(b).toString('base64url');
function signSession(payload){const body=b64u(JSON.stringify({...payload,exp:Date.now()+30*864e5}));
 const sig=crypto.createHmac('sha256',SESSION_SECRET).update(body).digest('base64url');return body+'.'+sig}
function readSession(tok){try{const[body,sig]=String(tok).split('.');if(!body||!sig)return null;
 const want=crypto.createHmac('sha256',SESSION_SECRET).update(body).digest('base64url');
 if(sig.length!==want.length||!crypto.timingSafeEqual(Buffer.from(sig),Buffer.from(want)))return null;
 const p=JSON.parse(Buffer.from(body,'base64url').toString());return p.exp>Date.now()?p:null}catch{return null}}
const rate=new Map();
function limited(ip,key,max,win){const k=ip+key,now=Date.now(),a=(rate.get(k)||[]).filter(t=>now-t<win);a.push(now);rate.set(k,a);return a.length>max}
function send(res,code,obj,headers={}){const b=Buffer.from(JSON.stringify(obj));res.writeHead(code,{'Content-Type':'application/json','Content-Length':b.length,...headers});res.end(b)}
function body(req){return new Promise(r=>{let d='';req.on('data',c=>{d+=c;if(d.length>4e6)req.destroy()});req.on('end',()=>{try{r(JSON.parse(d||'{}'))}catch{r({})}})})}
function auth(req){const c=req.headers.cookie||'',m=c.match(/sid=([^;]+)/);return m?readSession(decodeURIComponent(m[1])):null}
function setSid(res,s){return {'Set-Cookie':`sid=${signSession(s)}; HttpOnly; Path=/; SameSite=Lax; Max-Age=${30*86400}`}}
const pubUser=u=>u?{id:u.id,name:u.name,email:u.email,phone:u.phone||''}:null;
const ADMIN_EMAIL=(process.env.ADMIN_EMAIL||'iaomn8406@gmail.com').toLowerCase();
const ADMIN_HASH=process.env.ADMIN_PASSWORD_HASH||(db.admin&&db.admin.passwordHash)||'';

// ---- Email (Resend if configured, else stored in outbox for admin) ----
async function email(to,subject,html){
  const rec={id:uid(),to,subject,html,at:new Date().toISOString(),sent:false};
  if(process.env.RESEND_API_KEY&&to){
    try{const r=await fetch('https://api.resend.com/emails',{method:'POST',headers:{Authorization:'Bearer '+process.env.RESEND_API_KEY,'Content-Type':'application/json'},body:JSON.stringify({from:process.env.ORDER_EMAIL_FROM||'Sneakers <orders@example.com>',to:[to],subject,html})});
      rec.sent=r.ok;rec.status=r.status;}catch(e){rec.error=String(e.message||e)}
  }
  db.outbox.push(rec);save();return rec;
}
const money=n=>n.toLocaleString('en-EG')+' EGP';
function orderEmailHtml(o,title){return `<div style="font-family:Arial"><h2>${title}</h2><p>Order <b>${o.code}</b> — ${o.status}</p><ul>${o.items.map(i=>`<li>${i.name} — ${i.colour} — size ${i.size} × ${i.qty} — ${money(i.price*i.qty)}</li>`).join('')}</ul><p>Subtotal ${money(o.subtotal)} · Shipping ${money(o.shipping)} · <b>Total ${money(o.total)} (Cash on delivery)</b></p><p>${o.customer.name} · ${o.customer.phone} · ${o.customer.governorate} — ${o.customer.address}</p></div>`}

// ---- Vendoor integration (Atlas pattern; active only when env configured) ----
// Env lookup tolerant of naming variants/case/quotes: Vercel env names are
// case-sensitive and a value only reaches Production if scoped to Production
// AND the project is redeployed after adding it. Canonical names remain
// VENDOOR_EMAIL / VENDOOR_PASSWORD / VENDOOR_API_TOKEN / VENDOOR_BASE_URL.
const envGet=(...names)=>{const norm=x=>String(x).toUpperCase().replace(/[^A-Z0-9]/g,'');
  for(const n of names){const want=norm(n);
    for(const k of Object.keys(process.env))if(norm(k)===want){
      const v=String(process.env[k]||'').trim().replace(/^["']|["']$/g,'');
      if(v)return v}}
  return ''};
const vEmail=()=>envGet('VENDOOR_EMAIL','VENDOOR_MAIL','VENDOOR_USERNAME','VENDOOR_USER','VEN_DOOR_EMAIL');
const vPassword=()=>envGet('VENDOOR_PASSWORD','VENDOOR_PASS','VEN_DOOR_PASSWORD');
const vTokenEnv=()=>envGet('VENDOOR_API_TOKEN','VENDOOR_TOKEN','VEN_DOOR_API_TOKEN');
const vEnvStatus=()=>({email:!!vEmail(),password:!!vPassword(),token:!!vTokenEnv(),
  missing:[...(!vEmail()&&!vTokenEnv()?['VENDOOR_EMAIL']:[]),...(!vPassword()&&!vTokenEnv()?['VENDOOR_PASSWORD']:[])]});
const vMissingMsg=()=>{const m=vEnvStatus().missing;
  return 'Vendoor is NOT connected on this deployment. Missing on the server: '+(m.join(' + ')||'none')+
  '. In Vercel: Project > Settings > Environment Variables, add them for the Production environment (exact names VENDOOR_EMAIL and VENDOOR_PASSWORD), then Deployments > Redeploy. Adding variables alone does not update the live site.'};
let vendoorToken=vTokenEnv()||null;
const VB=()=>(envGet('VENDOOR_BASE_URL','VEN_DOOR_BASE_URL')||'https://aff.ven-door.com').replace(/\/$/,'');
const vConfigured=()=>!!(vTokenEnv()||(vEmail()&&vPassword()));
const vDryRun=()=>envGet('VENDOOR_DRY_RUN')==='1';
async function vendoorLogin(){
  if(vendoorToken)return vendoorToken;
  if(!vEmail()||!vPassword())return null;
  const r=await fetch(VB()+'/api/easy/orders/login',{method:'POST',headers:{'Content-Type':'application/json',Accept:'application/json',lang:'ar'},body:JSON.stringify({email:vEmail(),password:vPassword()})});
  const j=await r.json().catch(()=>({}));
  if(!r.ok||j.status===0)throw new Error('Vendoor login failed');
  vendoorToken=j.data?.api_token||j.data?.token;return vendoorToken;
}
async function vFetch(path,opts={},retry=true){
  const tok=await vendoorLogin();if(!tok)throw new Error('Vendoor credentials not configured');
  const r=await fetch(VB()+path,{...opts,headers:{Authorization:'Bearer '+tok,Accept:'application/json',lang:'ar','Content-Type':'application/json',...(opts.headers||{})}});
  const j=await r.json().catch(()=>({}));
  if((r.status===401||/unauthenticated/i.test(j.msg||''))&&retry&&!vTokenEnv()){vendoorToken=null;return vFetch(path,opts,false)}
  return{r,j};
}
async function vendoorLocations(){ // public endpoint: governorates + cities + live shipping
  const r=await fetch(VB()+'/api/easy/orders/cities',{headers:{Accept:'application/json',lang:'ar'}});
  const j=await r.json().catch(()=>({}));return j.data||j;
}

// --- Vendoor location matching: Vendoor returns Arabic names only (name_en null),
// checkout historically sent English ("Cairo") -> no match, order never forwarded.
const GOV_ALIASES={cairo:'القاهرة',giza:'الجيزة',alexandria:'الأسكندرية',dakahlia:'الدقهلية','red sea':'البحر الأحمر',beheira:'البحيرة',fayoum:'الفيوم',faiyum:'الفيوم',gharbia:'الغربية',ismailia:'الإسماعيلية',menofia:'المنوفية',monufia:'المنوفية',minya:'المنيا',qalyubia:'القليوبية',suez:'السويس',aswan:'أسوان',asyut:'أسيوط','beni suef':'بني سويف','port said':'بور سعيد',damietta:'دمياط',sharqia:'الشرقية','south sinai':'جنوب سيناء','kafr el sheikh':'كفر الشيخ',matrouh:'مطروح',luxor:'الأقصر',qena:'قنا','north sinai':'شمال سيناء','north coast':'الساحل الشمالي',sahel:'الساحل الشمالي'};
const CITY_ALIASES={mansoura:'المنصورة',tanta:'طنطا',zagazig:'الزقازيق',banha:'بنها',damanhour:'دمنهور','kafr el dawar':'كفر الدوار','nasr city':'مدينة نصر',maadi:'المعادى','new cairo':'القاهرة الجديدة',heliopolis:'مصر الجديدة',shubra:'شبرا',dokki:'الدقي','6th of october':'6 أكتوبر',october:'6 أكتوبر',zamalek:'الزمالك',ismailia:'الإسماعيلية',suez:'السويس','port said':'بور سعيد',damietta:'دمياط',luxor:'الأقصر',aswan:'أسوان',asyut:'أسيوط',minya:'المنيا',sohag:'سوهاج',qena:'قنا',fayoum:'الفيوم','beni suef':'بني سويف',shibin:'شبين الكوم','kafr el sheikh':'كفر الشيخ',arish:'العريش',hurghada:'الغردقة','sharm el sheikh':'شرم الشيخ'};
function normLoc(s){return String(s||'').trim().toLowerCase().replace(/[\u064B-\u0652]/g,'').replace(/[إأآ]/g,'ا').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/\s+/g,' ')}
function locMatch(a,b){const x=normLoc(a),y=normLoc(b);return !!x&&!!y&&(x===y||x.includes(y)||y.includes(x))}
function resolveVendoorLocation(govs,govInput,areaInput,govIdIn,cityIdIn){
  govs=(govs||[]).filter(g=>g&&g.id);
  const govAr=GOV_ALIASES[normLoc(govInput)]||govInput;
  const areaAr=CITY_ALIASES[normLoc(areaInput)]||areaInput;
  let g=govs.find(x=>String(x.id)===String(govIdIn))||govs.find(x=>locMatch(x.name,govAr)||locMatch(x.name_en,govInput));
  // City typed in another governorate (e.g. Cairo + mansoura) -> correct governorate wins
  if(areaAr){for(const gg of govs){const c=(gg.city||[]).find(x=>normLoc(x.name)===normLoc(areaAr)||normLoc(x.name_en)===normLoc(areaInput));if(c)return{gov:gg,city:c}}}
  if(!g)return null;
  const cities=g.city||[];
  const c=cities.find(x=>String(x.id)===String(cityIdIn))||cities.find(x=>locMatch(x.name,areaAr)||locMatch(x.name_en,areaInput))||cities[0];
  return c?{gov:g,city:c}:null;
}
let locCache={at:0,data:null};

async function vendoorForward(order){
  try{
    if(vDryRun())return{forwarded:false,reason:'dry-run: VENDOOR_DRY_RUN=1 in Vercel — set it to 0 and Redeploy, then Re-forward'};
    if(!vConfigured())return{forwarded:false,reason:vMissingMsg()};
    // resolve governorate/city IDs live (names matched, Arabic or English)
    let govId=order.customer.governorateId||'',cityId=order.customer.cityId||'';
    try{const loc=await vendoorLocations();const govs=Array.isArray(loc)?loc:(loc.governorates||loc.cities||[]);
      const hit=resolveVendoorLocation(govs,order.customer.governorate,order.customer.area,govId,cityId);
      if(hit){govId=hit.gov.id;cityId=hit.city.id;order.customer.governorate=hit.gov.name;order.customer.area=hit.city.name;order.customer.governorateId=govId;order.customer.cityId=cityId;}}catch(e){return{forwarded:false,reason:'Vendoor locations: '+(e.message||e)}}
    if(!govId||!cityId)return{forwarded:false,reason:'Vendoor governorate/city not matched for "'+order.customer.governorate+'" / "'+(order.customer.area||'')+'"'};
    // Resolve exact Vendoor variant per item and send Vendoor's own exact
    // colour key + size string (wrong spelling = PHP "code" on null).
    const vProducts=[];
    for(const i of order.items){
      if(!i.vendoorId)return{forwarded:false,reason:'Product not linked to Vendoor: '+i.name};
      let raw;try{raw=await vendoorRawProduct(i.vendoorId)}
      catch(e){return{forwarded:false,reason:'Vendoor variant check failed for '+i.name+': '+(e.message||e)}}
      const r=resolveVendoorVariant(raw,i.colour,i.vendoorColour||i.colourAr,i.size);
      if(!r.ok)return{forwarded:false,reason:i.name+': '+r.reason};
      i.vendoorColour=r.colour;i.vendoorSize=r.size;
      vProducts.push({id:i.vendoorId,quantity:i.qty,price:i.price,attributes:{color:r.colour,size:String(r.size)}});
    }
    const payload={name:order.customer.name,phone:order.customer.phone,another_phone:order.customer.phone2||order.customer.phone,
      governorate:govId,city:cityId,address:[order.customer.address,order.customer.area].filter(Boolean).join(' — '),
      modrator:'Mohamed Reda Sneakers',facebook_name:'',facebook_link:'',notes:order.customer.notes||'',
      shipping_cost:order.shipping,shipping_date:new Date().toISOString().slice(0,10),
      products:vProducts};
    for(let attempt=0;attempt<8;attempt++){
      const{r,j}=await vFetch('/api/create/order',{method:'POST',body:JSON.stringify(payload)});
      if(r.ok&&j.status!==0)return{forwarded:true,ref:j.data?.random_number||j.data?.order_code||j.data?.id||null};
      const m=String(j.msg||j.message||'').match(/undefined (?:array key|index) "([^"]+)"/i);
      if(m&&!(m[1] in payload)){payload[m[1]]='';continue}
      const em=String(j.msg||j.message||r.status);return{forwarded:false,reason:/read property .code. on null/i.test(em)?'Vendoor could not match this product colour/size — check the variant in admin, then Re-forward':('Vendoor: '+em)};
    }
    return{forwarded:false,reason:'Vendoor retry exhausted'};
  }catch(e){return{forwarded:false,reason:String(e.message||e)}}
}
async function vendoorImport(){
  const cats=await vFetch('/api/categories');const list=cats.j.data?.categories||[];
  const all=[];
  for(const c of list){for(let page=1;page<=20;page++){const{r,j}=await vFetch(`/api/products?category_id=${c.id}&page=${page}`);
    const prods=j.data?.products||[];all.push(...prods);if(!j.data?.more||!prods.length)break;}}
  return all;
}
let vCatalogCache={at:0,list:[]};
async function vendoorCatalog(){if(Date.now()-vCatalogCache.at<300000&&vCatalogCache.list.length)return vCatalogCache.list;
  const list=await vendoorImport();vCatalogCache={at:Date.now(),list};return list}
// Name search must NOT sync the whole catalog (~90 requests -> Vercel timeout,
// which looked like "nothing appeared"). Scan category pages in small parallel
// batches and stop as soon as enough matches are found.
async function vendoorSearchByName(q){
  if(Date.now()-vCatalogCache.at<300000&&vCatalogCache.list.length)
    return vCatalogCache.list.filter(x=>String(x.name||'').toLowerCase().includes(q)).slice(0,12);
  const cats=await vFetch('/api/categories');const list=cats.j.data?.categories||[];
  const jobs=[];for(const c of list)for(let page=1;page<=6;page++)jobs.push([c.id,page]);
  const found=[];let scanned=0;
  for(let i=0;i<jobs.length&&found.length<12&&scanned<70;i+=5){
    const batch=jobs.slice(i,i+5);scanned+=batch.length;
    const pages=await Promise.all(batch.map(([cid,page])=>vFetch(`/api/products?category_id=${cid}&page=${page}`).then(x=>x.j.data?.products||[]).catch(()=>[])));
    for(const prods of pages)for(const pr of prods)
      if(String(pr.name||'').toLowerCase().includes(q)&&!found.some(f=>f.id===pr.id))found.push(pr);
  }
  return found.slice(0,12)}
const COLOUR_AR={'اسود':'Black','أسود':'Black','ابيض':'White','أبيض':'White','رمادي':'Grey','بيج':'Beige','كحلي':'Navy','برجندي':'Burgundy','ازرق':'Blue','أزرق':'Blue','لبني':'Light Blue','احمر':'Red','أحمر':'Red','بينك':'Pink','وردي':'Pink','اخضر':'Green','أخضر':'Green','زيتي':'Olive','برتقالي':'Orange','بنفسجي':'Lavender','موف':'Lavender','بني':'Brown','دهبي':'Gold','فضي':'Grey'};
const COLOUR_AR_REV={Black:'اسود',White:'ابيض',Grey:'رمادي',Gray:'رمادي',Beige:'بيج',Navy:'كحلي',Burgundy:'برجندي',Blue:'ازرق','Light Blue':'لبني',Red:'احمر',Pink:'بينك',Green:'اخضر',Olive:'زيتي',Brown:'بني','Black-White':'اسود','Black-Grey':'اسود'};
// --- Exact Vendoor variant mapping -------------------------------------
// Vendoor variants shape: { "<arabic colour>": ["39","40",...] } but keys
// vary in spelling (أسود/اسود, جملي vs بيج, رصاصي vs رمادي, compound
// colours) and sizes may be nested objects. Parse every shape, match with
// Arabic normalization + synonyms, and always send Vendoor's OWN exact
// colour key + exact size string back in the order payload.
const COLOUR_SYNONYMS={Black:['اسود','أسود','black'],White:['ابيض','أبيض','white'],Beige:['بيج','جملي','كافيه','لاتيه','beige','camel'],Grey:['رمادي','رصاصي','جراي','grey','gray'],Navy:['كحلي','نيلي','navy'],Burgundy:['برجندي','نبيتي','عنابي','خمري','burgundy'],Blue:['ازرق','أزرق','blue'],'Light Blue':['لبني','سماوي','ازرق فاتح','light blue'],Olive:['زيتي','اخضر زيتي','olive'],Brown:['بني','brown'],Red:['احمر','أحمر','red'],Pink:['بينك','وردي','pink'],Green:['اخضر','أخضر','green'],Orange:['برتقالي','orange'],Lavender:['موف','بنفسجي','lavender','purple'],Gold:['دهبي','ذهبي','gold']};
function normColour(x){return String(x||'').trim().toLowerCase().replace(/[\u064B-\u0652\u0640]/g,'').replace(/[إأآ]/g,'ا').replace(/ؤ/g,'و').replace(/ئ/g,'ي').replace(/ة/g,'ه').replace(/ى/g,'ي').replace(/^(ال)/,'').replace(/[^a-z0-9\u0600-\u06FF]+/g,' ').replace(/\s+/g,' ').trim()}
function parseVendoorVariants(raw){
 const out={};const v=raw&&raw.variants;
 const add=(colour,sizes)=>{colour=String(colour||'').trim();if(!colour)return;
  const list=[];
  const push=x=>{if(x==null)return;
   if(typeof x==='object'){push(x.size??x.name??x.value??x.code??Object.keys(x)[0]);return}
   const t=String(x).trim();if(t&&!list.includes(t))list.push(t)};
  if(Array.isArray(sizes))sizes.forEach(push);
  else if(sizes&&typeof sizes==='object')Object.keys(sizes).forEach(push);
  else push(sizes);
  out[colour]=[...new Set([...(out[colour]||[]),...list])]};
 if(Array.isArray(v))for(const e of v){if(!e||typeof e!=='object')continue;
   add(e.color||e.colour||e.name||e['اللون'],e.sizes||e.size||e['المقاس']||e.options||e.values)}
 else if(v&&typeof v==='object')for(const[k,val]of Object.entries(v))add(k,val);
 if(!Object.keys(out).length&&raw&&raw.sizes){const flat=[];const walk=x=>{if(Array.isArray(x))x.forEach(walk);else if(x!=null)flat.push(String(x))};walk(raw.sizes);if(flat.length)out['']=[...new Set(flat)]}
 return out}
function colourCandidates(colourEn,colourAr){
 const cands=new Set();
 const add=x=>{if(x)cands.add(normColour(x))};
 add(colourAr);add(colourEn);
 for(const[en,syns]of Object.entries(COLOUR_SYNONYMS)){
   if(normColour(en)===normColour(colourEn)||syns.some(x=>normColour(x)===normColour(colourAr)||normColour(x)===normColour(colourEn))){
     add(en);syns.forEach(add)}}
 // compound colours e.g. Black-White / Black-Grey
 const parts=String(colourEn||'').split(/[-/x×]/).map(x=>x.trim()).filter(Boolean);
 if(parts.length>1){const arParts=parts.map(pt=>(COLOUR_SYNONYMS[pt]||[pt])[0]);
   [arParts.join(' '),arParts.join('/'),arParts.join('-'),arParts.join('x'),arParts.join('×'),
    [...arParts].reverse().join(' '),[...arParts].reverse().join('/'),
    parts.join(' '),parts.join('/')].forEach(add);
   parts.forEach(pt=>{(COLOUR_SYNONYMS[pt]||[]).forEach(add);add(pt)})}
 return cands}
function resolveVendoorVariant(raw,colourEn,colourAr,size){
 const vars=parseVendoorVariants(raw);const keys=Object.keys(vars);
 if(!keys.length)return{ok:false,reason:'Vendoor product has no variants',available:[]};
 if(keys.length===1&&keys[0]===''){const sizes=vars['']||[];const want=String(size).trim();const exact=sizes.find(x=>String(x).trim()===want)||sizes.find(x=>(String(x).match(/\d+/)||[])[0]===want);if(sizes.length&&!exact)return{ok:false,reason:'Vendoor size '+want+' not available (available: '+[...new Set(sizes)].join(', ')+')',sizes};return{ok:true,colour:colourAr||colourEn,size:exact||want,sizes}}
 const cands=colourCandidates(colourEn,colourAr);
 let key=keys.find(k=>cands.has(normColour(k)));
 if(!key){ // partial containment, longest key first (compound keys)
   key=[...keys].sort((a,b)=>b.length-a.length).find(k=>{const nk=normColour(k);
     return[...cands].some(c=>c&&(nk.includes(c)||c.includes(nk)))})}
 if(!key)return{ok:false,reason:'Vendoor colour not found: '+colourEn+' (available: '+keys.join(', ')+')',available:keys};
 const sizes=vars[key]||[];
 const want=String(size).trim();
 const exact=sizes.find(x=>String(x).trim()===want)||sizes.find(x=>(String(x).match(/\d+/)||[])[0]===want);
 if(sizes.length&&!exact)return{ok:false,reason:'Vendoor size '+want+' not available for '+key+' (available: '+sizes.join(', ')+')',available:keys,colour:key,sizes};
 return{ok:true,colour:key,size:exact||want,sizes}}
let variantCache={at:0,data:null};
async function vendoorVariantTable(){
 if(variantCache.data&&Date.now()-variantCache.at<300000)return variantCache.data;
 const m=await mergedProducts();const table=[];
 for(const p of m.products){if(!p.vendoorId)continue;
  try{const raw=await vendoorRawProduct(p.vendoorId);const vars=parseVendoorVariants(raw);
   const rows=[];
   for(const c of(p.colours||[])){const sizes=(c.sizes&&c.sizes.length?c.sizes:p.sizes)||[];
     for(const sz of sizes){const r=resolveVendoorVariant(raw,c.name,c.colourAr,sz);
       rows.push({colour:c.name,size:sz,ok:r.ok,vendoorColour:r.colour||null,vendoorSize:r.size||null,...(r.ok?{}:{reason:r.reason})})}}
   table.push({vendoorId:p.vendoorId,name:p.name,rawKeys:Object.keys(raw||{}),variants:vars,rows,
     matched:rows.filter(r=>r.ok).length,total:rows.length});
  }catch(e){table.push({vendoorId:p.vendoorId,name:p.name,error:String(e.message||e),rows:[],matched:0,total:0})}}
 if(table.every(t=>!t.error))variantCache={at:Date.now(),data:table};return table}

function vImage(raw){let img=raw.main_photo||(Array.isArray(raw.images)&&raw.images[0])||'';
  if(!img)return '';
  const file=String(img).split('/').pop();
  if(/^https?:\/\//.test(img)&&!/storage\/products_image/.test(img))return img;
  // Atlas-verified: API path /storage/products_image/<file> is dead; real file
  // lives at /uploads/products_images/<vendoorId-4829>/<file>.
  return VB()+'/uploads/products_images/'+(+raw.id-4829)+'/'+file}
function shortName(name){const n=String(name||'').trim();
 const code=n.match(/[A-Za-z]{1,6}\d{1,4}[A-Za-z]?/);
 const latin=n.replace(/[^A-Za-z0-9 ]/g,' ').replace(/\s+/g,' ').trim();
 if(/[\u0600-\u06FF]/.test(n))return code?code[0].toUpperCase():(latin||'SNEAKERS');
 return n.length>26?n.split(' ').slice(0,3).join(' '):n}
function normalizeVendoor(raw,over={}){
  const variants=parseVendoorVariants(raw);
  const img=vImage(raw);
  const colours=Object.keys(variants).length?Object.entries(variants).map(([ar,sizes])=>{
    const name=COLOUR_AR[ar.trim()]||ar.trim();
    const sz=(Array.isArray(sizes)?sizes:[]).map(x=>+x).filter(x=>x>0);
    return{name,colourAr:ar.trim(),vendoorColour:ar.trim(),image:img,theme:THEME_BY_COLOUR[name]||'Panda',...(sz.length?{sizes:sz}:{})};
  }):[{name:'Black',image:img,theme:'Panda'}];
  const sizes=[...new Set(colours.flatMap(c=>c.sizes||[]))].sort((a,b)=>a-b);
  const buy=+raw.purchasing_price||0,comm=+raw.commission||0;
  const price=+over.price||+raw.minimum_price||(buy+comm)||buy||0;
  const name=String(raw.name||'').replace(/\([^)]*\)/g,'').replace(/\s+/g,' ').trim();
  let desc=String(raw.description||'').replace(/<[^>]+>/g,' ').replace(/\s+/g,' ')
    .replace(/لينك الميديا|رابط الميديا|media link/gi,'').trim();
  desc=desc.length>110?desc.slice(0,110).replace(/\s+\S*$/,'')+'…':desc;
  if(!desc)desc='Everyday comfort, true to size.';
  return{vendoorId:+raw.id||null,name,shortName:shortName(name),price,compareAtPrice:over.compareAtPrice?+over.compareAtPrice:null,
    minPrice:+raw.minimum_price||null,maxPrice:+raw.maximum_price||null,buyPrice:buy||null,commission:comm||null,
    stock:50,active:true,category:over.category||'Sneakers',sizes:sizes.length?sizes:[41,42,43,44,45],
    fit:'True to size',description:desc,colours,image:img};
}
async function vendoorDetail(id){const{r,j}=await vFetch('/api/product/'+id);
  const raw=j.data?.product||j.data||null;
  if(!raw||!raw.id)throw new Error('Vendoor product '+id+' not found');
  return raw}
let vCatalogById={at:0,map:null};
async function vendoorCatalogById(){
 if(vCatalogById.map&&Date.now()-vCatalogById.at<600000)return vCatalogById.map;
 const list=await vendoorImport();const map=new Map();
 for(const pr of list)if(pr&&pr.id)map.set(+pr.id,pr);
 vCatalogById={at:Date.now(),map};return map}
async function vendoorRawProduct(id){
 // Catalog list carries variants {colour:[sizes]}; detail endpoint often
 // returns only sizes and intermittently "not found" after the first call.
 try{const map=await vendoorCatalogById();const cat=map.get(+id);
   if(cat&&Object.keys(parseVendoorVariants(cat)).some(k=>k))return cat}catch(e){}
 for(let attempt=0;attempt<3;attempt++){
   try{const raw=await vendoorDetail(id);
     if(Object.keys(parseVendoorVariants(raw)).some(k=>k))return raw;
     try{const map=await vendoorCatalogById();const cat=map.get(+id);
       if(cat)return{...cat,...raw,variants:cat.variants||raw.variants,sizes:raw.sizes||cat.sizes}}catch(e){}
     return raw}
   catch(e){vendoorToken=vTokenEnv()||null; // force fresh login and retry
     if(attempt===2)throw e;await new Promise(r=>setTimeout(r,600))}}
}
async function handler(req,res){
  res.setHeader('X-Content-Type-Options','nosniff');res.setHeader('X-Frame-Options','SAMEORIGIN');
  res.setHeader('Referrer-Policy','same-origin');res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
  const u=new URL(req.url,'http://x'),p=u.pathname,ip=req.socket.remoteAddress||'';
  try{
  if(p.startsWith('/api/')){
    if(limited(ip,p,120,60000))return send(res,429,{error:'Too many requests'});
    const s=auth(req);let me=null;
    if(s&&s.userId){me=db.users.find(x=>x.id===s.userId||x.email===s.userId)||null;
     if(!me&&String(s.userId).includes('@')){me=await sbCustomerByEmail(s.userId);if(me)db.users.push(me)}}
    const isAdmin=!!(s&&s.admin);
    if(p==='/api/vendoor-variants'&&req.method==='GET'){try{const table=await vendoorVariantTable();
      return send(res,200,{ok:table.every(t=>t.matched===t.total),matched:table.reduce((a,t)=>a+t.matched,0),total:table.reduce((a,t)=>a+t.total,0),table})}
      catch(e){return send(res,502,{ok:false,error:String(e.message||e)})}}
    if(p==='/api/health')return send(res,200,{ok:true,products:db.products.filter(x=>x.active).length,vendoorConfigured:vConfigured(),vendoorDryRun:vDryRun(),vendoorEnv:vEnvStatus(),emailConfigured:!!process.env.RESEND_API_KEY,supabaseConfigured:sbOn(),supabaseError:sbError});
    if(p==='/api/products'&&req.method==='GET'){return send(res,200,await supabaseCatalog())}
    if(p==='/api/locations'&&req.method==='GET'){try{if(!locCache.data||Date.now()-locCache.at>3600000){const loc=await vendoorLocations();const govs=Array.isArray(loc)?loc:(loc.governorates||[]);locCache={at:Date.now(),data:govs.map(g=>({id:g.id,name:g.name,shipping_cost:g.shipping_cost||0,cities:(g.city||[]).map(c=>({id:c.id,name:c.name}))}))}}return send(res,200,{governorates:locCache.data})}catch(e){return send(res,502,{error:'locations unavailable',governorates:[]})}}
    if(p==='/api/shipping'&&req.method==='GET')return send(res,200,{shipping:db.shipping,freeOver:db.freeShippingOver,freeShippingEnabled:!!db.freeShippingEnabled});
    // tracking (customer journey)
    if(p==='/api/track'&&req.method==='POST'){const b=await body(req);db.events.push({id:uid(),type:String(b.type||'view').slice(0,40),productId:b.productId||null,email:me?me.email:(b.email||null),session:String(b.session||'').slice(0,40),at:new Date().toISOString()});if(db.events.length>5000)db.events=db.events.slice(-5000);save();return send(res,200,{ok:true})}
    // cart sync -> abandoned carts
    if(p==='/api/cart'&&req.method==='POST'){const b=await body(req);const key=me?me.email:String(b.session||'anon');
      const ex=db.carts.find(c=>c.key===key);const rec={key,email:me?me.email:(b.email||null),items:Array.isArray(b.items)?b.items:[],total:+b.total||0,updatedAt:new Date().toISOString(),reminded:false};
      if(ex)Object.assign(ex,rec);else db.carts.push(rec);save();await sbCartUpsert(rec);return send(res,200,{ok:true})}
    // auth
    if(p==='/api/auth/register'&&req.method==='POST'){const b=await body(req);const email=String(b.email||'').toLowerCase().trim();
      if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)||String(b.password||'').length<6||!b.name)return send(res,400,{error:'Name, valid email and password (6+) required'});
      if(await findUser(email))return send(res,409,{error:'Account already exists — sign in'});
      const user={id:uid(),name:String(b.name).slice(0,80),email,phone:String(b.phone||''),pass:hashPw(b.password),createdAt:new Date().toISOString()};
      const sb=await sbCustomerUpsert(user);
      if(sbOn()&&!sb.ok)return send(res,502,{error:'Could not save account: '+sb.error});
      if(sb.customer&&sb.customer.id)user.id=sb.customer.id;
      db.users.push(user);save();return send(res,200,{user:pubUser(user)},setSid(res,{userId:email}))}
    if(p==='/api/auth/login'&&req.method==='POST'){const b=await body(req);const email=String(b.email||'').toLowerCase().trim();
      if(limited(ip,'login',10,300000))return send(res,429,{error:'Too many attempts'});
      const user=await findUser(email);
      if(!user||!checkPw(String(b.password||''),user.pass))return send(res,401,{error:'Wrong email or password'});
      return send(res,200,{user:pubUser(user)},setSid(res,{userId:email}))}
    if(p==='/api/auth/me')return send(res,200,{user:pubUser(me),admin:isAdmin});
    if(p==='/api/auth/logout'&&req.method==='POST'){return send(res,200,{ok:true},{'Set-Cookie':'sid=; HttpOnly; Path=/; SameSite=Lax; Max-Age=0'})}
    // orders — account required, idempotent, stock-checked, saved BEFORE Vendoor/email
    if(p==='/api/orders'&&req.method==='POST'){
      if(!me)return send(res,401,{error:'Sign in required to order'});
      const b=await body(req),idem=String(b.idempotencyKey||'');
      if(idem){const dup=db.orders.find(o=>o.idempotencyKey===idem&&o.userId===me.id);if(dup)return send(res,200,{order:dup,duplicate:true})}
      const c=b.customer||{};
      if(!c.name||!/^01[0-9]{9}$/.test(String(c.phone||''))||!c.governorate||!c.address)return send(res,400,{error:'Name, Egyptian mobile (01xxxxxxxxx), governorate and address required'});
      if(c.phone2&&c.phone2===c.phone)return send(res,400,{error:'Second phone must differ'});
      if(!Array.isArray(b.items)||!b.items.length)return send(res,400,{error:'Cart is empty'});
      const items=[];let subtotal=0;db.products=(await mergedProducts()).products;
      for(const it of b.items){const prod=db.products.find(x=>x.id===it.productId&&x.active);
        if(!prod)return send(res,400,{error:'Unknown product'});
        if(!prod.sizes.includes(+it.size))return send(res,400,{error:`Size ${it.size} unavailable for ${prod.name}`});
        const col=prod.colours.find(x=>x.name===it.colour);if(!col)return send(res,400,{error:'Colour unavailable'});
        if(col.sizes&&!col.sizes.includes(+it.size))return send(res,400,{error:`${prod.name} ${col.name} not available in size ${it.size}`});
        const qty=Math.min(10,Math.max(1,+it.qty||1));
        if((prod.stock??999)<qty)return send(res,409,{error:`${prod.name} out of stock`});
        items.push({productId:prod.id,vendoorId:prod.vendoorId||null,name:prod.name,colour:col.name,colourAr:col.colourAr||COLOUR_AR_REV[col.name]||col.name,vendoorColour:col.vendoorColour||col.colourAr||null,size:+it.size,qty,price:prod.price});subtotal+=prod.price*qty;}
      const shipRow=db.shipping.find(x=>locMatch(x.governorate,c.governorate)||locMatch(x.governorate,GOV_ALIASES[normLoc(c.governorate)]||''));
      const shipping=(db.freeShippingEnabled&&subtotal>=db.freeShippingOver)?0:(shipRow&&shipRow.cost>0?shipRow.cost:db.defaultShipping); // Vendoor live shipping_cost where set (Cairo 45, Beheira 50); 0 in Vendoor = editable default base
      const order={id:uid(),code:'SNK-'+crypto.randomBytes(3).toString('hex').toUpperCase(),idempotencyKey:idem||uid(),userId:me.id,
        customer:{name:String(c.name).slice(0,80),phone:c.phone,phone2:c.phone2||'',email:me.email,governorate:c.governorate,governorateId:c.governorateId||'',cityId:c.cityId||'',area:c.area||'',address:String(c.address).slice(0,300),notes:c.notes||''},
        items,subtotal,shipping,total:subtotal+shipping,status:'new',vendoor:{forwarded:false},createdAt:new Date().toISOString(),history:[{status:'new',at:new Date().toISOString()}]};
      items.forEach(i=>{const prod=db.products.find(x=>x.id===i.productId);if(prod.stock!=null)prod.stock-=i.qty});
      db.orders.push(order);
      const cart=db.carts.find(x=>x.key===me.email);if(cart){cart.items=[];cart.total=0}
      save(); // saved first — email/Vendoor failure can never duplicate or lose the order
      const sbSave=await sbOrderUpsert(order);
      if(sbOn()&&!sbSave.ok)order.vendoor={forwarded:false,reason:'Order save to Supabase failed: '+sbSave.error};
      else{order.vendoor=await vendoorForward(order);save();await sbOrderUpsert(order)}
      await email(me.email,`Order ${order.code} confirmed — Sneakers`,orderEmailHtml(order,'Thanks! Your order is confirmed'));
      if(process.env.ORDER_EMAIL_TO)await email(process.env.ORDER_EMAIL_TO,`New order ${order.code} — ${money(order.total)}`,orderEmailHtml(order,'New order'));
      return send(res,201,{order});
    }
    if(p==='/api/my/orders'&&req.method==='GET'){if(!me)return send(res,401,{error:'Sign in required'});const all=await mergedOrders();return send(res,200,{orders:all.filter(o=>o.userId===me.id||o.customer.email===me.email)})}
    if(p==='/api/track-order'&&req.method==='GET'){const code=u.searchParams.get('code'),last4=u.searchParams.get('phone');
      const o=db.orders.find(x=>x.code===code&&x.customer.phone.endsWith(last4||'****'));
      if(!o)return send(res,404,{error:'Order not found'});return send(res,200,{code:o.code,status:o.status,total:o.total,createdAt:o.createdAt,history:o.history})}
    if(p==='/api/newsletter'&&req.method==='POST'){const b=await body(req);const e=String(b.email||'').toLowerCase();
      if(!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(e))return send(res,400,{error:'Valid email required'});
      if(!db.newsletter.includes(e))db.newsletter.push(e);save();return send(res,200,{ok:true})}
    if(p==='/api/contact'&&req.method==='POST'){const b=await body(req);db.messages.push({id:uid(),name:b.name,email:b.email,message:String(b.message||'').slice(0,2000),at:new Date().toISOString()});save();
      if(process.env.ORDER_EMAIL_TO)await email(process.env.ORDER_EMAIL_TO,'Contact form — Sneakers',`<p>${b.name} (${b.email})</p><p>${String(b.message||'')}</p>`);
      return send(res,200,{ok:true})}
    // ---- admin ----
    if(p==='/api/admin/login'&&req.method==='POST'){const b=await body(req);
      if(limited(ip,'adminlogin',10,300000))return send(res,429,{error:'Too many attempts'});
      if(String(b.email||'').toLowerCase().trim()!==ADMIN_EMAIL||!checkPw(String(b.password||''),ADMIN_HASH))return send(res,401,{error:'Wrong admin credentials'});
      return send(res,200,{ok:true},setSid(res,{admin:true}))}
    if(p.startsWith('/api/admin/')){
      if(!isAdmin)return send(res,401,{error:'Admin sign in required'});
      if(p==='/api/admin/overview'){const allOrders=await mergedOrders();return send(res,200,{orders:allOrders.length,revenue:db.orders.filter(o=>o.status!=='cancelled').reduce((a,o)=>a+o.total,0),
        customers:db.users.length,products:db.products.filter(x=>x.active).length,
        abandoned:db.carts.filter(c=>c.items.length).length,events:db.events.length,
        recentOrders:allOrders.slice(0,10),vendoorConfigured:vConfigured(),vendoorDryRun:vDryRun(),vendoorEnv:vEnvStatus(),emailConfigured:!!process.env.RESEND_API_KEY})}
      if(p==='/api/admin/orders')return send(res,200,{orders:await mergedOrders(),vendoorDryRun:vDryRun()});
      if(p==='/api/admin/order-status'&&req.method==='POST'){const b=await body(req);let o=db.orders.find(x=>x.id===b.id||x.code===b.id);
        if(!o){o=(await mergedOrders()).find(x=>x.id===b.id||x.code===b.id);if(o)db.orders.push(o)}
        if(!o)return send(res,404,{error:'Order not found'});
        const allowed=['new','confirmed','preparing','shipped','delivered','cancelled'];
        if(!allowed.includes(b.status))return send(res,400,{error:'Bad status'});
        if(b.status==='cancelled'&&o.status!=='cancelled')o.items.forEach(i=>{const prod=db.products.find(x=>x.id===i.productId);if(prod&&prod.stock!=null)prod.stock+=i.qty});
        o.status=b.status;o.history.push({status:b.status,at:new Date().toISOString()});save();await sbOrderUpsert(o);
        const titles={confirmed:'Your order is confirmed',preparing:'Your order is being prepared',shipped:'Your order is on its way',delivered:'Delivered — enjoy your sneakers!',cancelled:'Your order was cancelled'};
        if(titles[b.status])await email(o.customer.email,`Order ${o.code}: ${b.status}`,orderEmailHtml(o,titles[b.status]));
        return send(res,200,{order:o})}
      if(p==='/api/admin/reforward'&&req.method==='POST'){const b=await body(req);
        let o=db.orders.find(x=>x.id===b.id||x.code===b.id);
        if(!o){o=(await mergedOrders()).find(x=>x.id===b.id||x.code===b.id);if(o)db.orders.push(o)}
        if(!o)return send(res,404,{error:'Order not found'});
        if(o.vendoor&&o.vendoor.forwarded)return send(res,200,{order:o,alreadySent:true});
        o.vendoor=await vendoorForward(o);save();await sbOrderUpsert(o);return send(res,200,{order:o})}
      if(p==='/api/admin/delete-order'&&req.method==='POST'){const b=await body(req);
        const o=(await mergedOrders()).find(x=>x.id===b.id||x.code===b.id);
        if(!o)return send(res,404,{error:'Order not found'});
        const sb=await sbOrderDelete(o.code);
        if(sbOn()&&!sb.ok)return send(res,502,{error:'Could not delete from Supabase: '+sb.error});
        if(o.status!=='cancelled')o.items.forEach(i=>{const prod=db.products.find(x=>x.id===i.productId);if(prod&&prod.stock!=null)prod.stock+=i.qty});
        db.orders=db.orders.filter(x=>x.code!==o.code);save();
        return send(res,200,{ok:true,deleted:o.code})}
      if(p==='/api/admin/products'&&req.method==='GET'){const m=await mergedProducts();db.products=m.products;return send(res,200,{products:m.products,persistence:m.persistence,persistenceError:m.error||''})}
      if(p==='/api/admin/products'&&req.method==='POST'){const b=await body(req);
        if(b.id){const prod=db.products.find(x=>x.id===b.id);if(!prod)return send(res,404,{error:'Not found'});
          ['name','shortName','price','compareAtPrice','stock','active','sizes','colours','description','category','vendoorId','fit'].forEach(k=>{if(b[k]!==undefined)prod[k]=b[k]});if(b.name&&!b.shortName)prod.shortName=shortName(b.name);save();const sb=await sbUpsert([prod]);return send(res,sb.ok||sb.skipped?200:502,{product:prod,persisted:!!sb.ok,...(sb.error?{error:'Saved locally but Supabase failed: '+sb.error}:{})})}
        if(!b.name||!b.price)return send(res,400,{error:'Name and price required'});
        const prod={id:uid(),name:b.name,price:+b.price,compareAtPrice:b.compareAtPrice?+b.compareAtPrice:null,stock:b.stock??50,active:true,sizes:b.sizes||[41,42,43,44,45],colours:b.colours||[],description:b.description||'',category:b.category||'Sneakers',fit:b.fit||'True to size',vendoorId:b.vendoorId||null};
        prod.shortName=shortName(prod.name);db.products.push(prod);save();const sb=await sbUpsert([prod]);return send(res,sb.ok||sb.skipped?201:502,{product:prod,persisted:!!sb.ok,...(sb.error?{error:'Saved locally but Supabase failed: '+sb.error}:{})})}
      if(p==='/api/admin/vendoor-search'&&req.method==='POST'){try{
        if(!vConfigured())return send(res,400,{error:vMissingMsg()});
        const b=await body(req),q=String(b.query||'').trim();if(!q)return send(res,400,{error:'Paste a Vendoor link/ID or type a product name'});
        const idm=q.match(/product\/(\d+)/)||q.match(/^(\d+)$/);
        let raws=[];
        if(idm)raws=[await vendoorRawProduct(idm[1])];
        else raws=await vendoorSearchByName(q.toLowerCase());
        const results=raws.map(r=>normalizeVendoor(r)).map(r=>({...r,alreadyImported:db.products.some(x=>x.vendoorId===r.vendoorId)}));
        return send(res,200,{results})}catch(e){return send(res,502,{error:String(e.message||e)})}}
      if(p==='/api/admin/import-vendoor-product'&&req.method==='POST'){try{
        if(!vConfigured())return send(res,400,{error:vMissingMsg()});
        const b=await body(req);if(!b.vendoorId)return send(res,400,{error:'vendoorId required'});
        const raw=await vendoorRawProduct(b.vendoorId);
        const norm=normalizeVendoor(raw,{price:b.price,compareAtPrice:b.compareAtPrice,category:b.category});
        if(Array.isArray(b.images))norm.colours.forEach((c,i)=>{const im=b.images[i]||b.images[0];
          if(im&&/^data:image\/(png|webp|jpeg);base64,/.test(im)&&im.length<1800000)c.image=im});
        else if(b.image&&/^data:image\/(png|webp|jpeg);base64,/.test(b.image)&&b.image.length<1800000)
          norm.colours.forEach(c=>c.image=b.image);
        if(norm.minPrice&&norm.price<norm.minPrice)return send(res,400,{error:'Price below Vendoor minimum '+norm.minPrice+' EGP'});
        if(norm.maxPrice&&norm.price>norm.maxPrice)return send(res,400,{error:'Price above Vendoor maximum '+norm.maxPrice+' EGP'});
        const ex=db.products.find(x=>x.vendoorId===norm.vendoorId);
        if(ex){ // refresh from Vendoor but keep existing clean cut-out images per colour
          const oldImg={};(ex.colours||[]).forEach(c=>{if(c.image)oldImg[c.name]=c.image});
          norm.colours.forEach(c=>{if(oldImg[c.name])c.image=oldImg[c.name]});
          Object.assign(ex,norm);save();const sb=await sbUpsert([ex]);return send(res,sb.ok||sb.skipped?200:502,{product:ex,updated:true,persisted:!!sb.ok,...(sb.error?{error:'Imported locally but Supabase failed: '+sb.error}:{})})}
        const prod={id:'vendoor-'+norm.vendoorId,...norm};db.products.push(prod);save();const sb=await sbUpsert([prod]);return send(res,sb.ok||sb.skipped?201:502,{product:prod,updated:false,persisted:!!sb.ok,...(sb.error?{error:'Imported locally but Supabase failed: '+sb.error}:{})});
        }catch(e){return send(res,502,{error:String(e.message||e)})}}
      if(p==='/api/admin/import-vendoor'&&req.method==='POST'){try{const list=await vendoorImport();
        return send(res,200,{ok:true,count:Array.isArray(list)?list.length:0,note:'Fetched from Vendoor. Map/activate items in Products.',sample:Array.isArray(list)?list.slice(0,3):list})}
        catch(e){return send(res,502,{error:String(e.message||e)})}}
      if(p==='/api/admin/delete-product'&&req.method==='POST'){const b=await body(req);
        const i=db.products.findIndex(x=>x.id===b.id);if(i<0)return send(res,404,{error:'Product not found'});
        const[removed]=db.products.splice(i,1);save();const sb=await sbDelete(removed.id);return send(res,sb.ok||sb.skipped?200:502,{ok:true,removed:removed.name,...(sb.error?{error:'Deleted locally but Supabase failed: '+sb.error}:{})})}
      if(p==='/api/admin/image-proxy'&&req.method==='GET'){try{
        const target=new URL(u.searchParams.get('url')||'');
        if(!/(^|\.)ven-door\.com$/.test(target.hostname))return send(res,400,{error:'Only Vendoor images can be proxied'});
        const r=await fetch(target);if(!r.ok)return send(res,502,{error:'Image fetch failed '+r.status});
        const buf=Buffer.from(await r.arrayBuffer());
        res.writeHead(200,{'Content-Type':r.headers.get('content-type')||'image/jpeg','Content-Length':buf.length,'Cache-Control':'private, max-age=3600'});
        return res.end(buf)}catch(e){return send(res,502,{error:String(e.message||e)})}}
      if(p==='/api/admin/customers'){const sb=await sbCustomers();const out=[...sb];
        for(const u of db.users.map(pubUser))if(!out.some(x=>x.email===u.email))out.push(u);
        return send(res,200,{customers:out,newsletter:db.newsletter})}
      if(p==='/api/admin/carts')return send(res,200,{carts:await mergedCarts()});
      if(p==='/api/admin/cart-remind'&&req.method==='POST'){const b=await body(req);const c=db.carts.find(x=>x.key===b.key);
        if(!c||!c.email)return send(res,400,{error:'No email for this cart'});
        await email(c.email,'You left sneakers in your bag',`<p>Your bag (${money(c.total)}) is waiting.</p><ul>${c.items.map(i=>`<li>${i.name||i.productId} × ${i.qty}</li>`).join('')}</ul>`);
        c.reminded=true;save();return send(res,200,{ok:true})}
      if(p==='/api/admin/events')return send(res,200,{events:[...db.events].reverse().slice(0,300)});
      if(p==='/api/admin/shipping'&&req.method==='POST'){const b=await body(req);
        if(Array.isArray(b.shipping))db.shipping=b.shipping;if(b.freeShippingOver!=null)db.freeShippingOver=Math.max(0,+b.freeShippingOver||0);if(b.freeShippingEnabled!=null)db.freeShippingEnabled=!!b.freeShippingEnabled;if(b.defaultShipping!=null)db.defaultShipping=+b.defaultShipping;
        save();return send(res,200,{shipping:db.shipping,freeOver:db.freeShippingOver,freeShippingEnabled:!!db.freeShippingEnabled})}
      if(p==='/api/admin/send-status-email'&&req.method==='POST'){const b=await body(req);
        const allowed=['confirmed','preparing','shipped','delivered','cancelled'];
        if(!allowed.includes(b.status))return send(res,400,{error:'Choose a status'});
        let targets=[];
        if(b.all)targets=db.orders.filter(o=>o.customer&&o.customer.email);
        else if(Array.isArray(b.orderIds)&&b.orderIds.length)targets=db.orders.filter(o=>b.orderIds.includes(o.id));
        else if(Array.isArray(b.emails)&&b.emails.length)targets=b.emails.map(e=>({code:'—',status:b.status,items:[],subtotal:0,shipping:0,total:0,customer:{name:'',phone:'',governorate:'',address:'',email:e}}));
        if(!targets.length)return send(res,400,{error:'Select at least one customer/order, or choose All'});
        const titles={confirmed:'Your order is confirmed',preparing:'Your order is being prepared',shipped:'Your order is on its way',delivered:'Delivered — enjoy your sneakers!',cancelled:'Your order was cancelled'};
        let sent=0,stored=0;
        for(const o of targets){const rec=await email(o.customer.email,`Order ${o.code}: ${b.status} — Sneakers`,orderEmailHtml({...o,status:b.status},titles[b.status]));
          if(rec.sent)sent++;else stored++}
        return send(res,200,{ok:true,count:targets.length,sent,stored,resendConfigured:!!process.env.RESEND_API_KEY,
          note:process.env.RESEND_API_KEY?'Sent via Resend':'Stored in outbox — link Resend (RESEND_API_KEY) to actually send'})}
      if(p==='/api/admin/outbox')return send(res,200,{outbox:[...db.outbox].reverse().slice(0,100)});
      if(p==='/api/admin/messages')return send(res,200,{messages:[...db.messages].reverse()});
    }
    return send(res,404,{error:'Not found'});
  }
  // static
  let fp=path.join(ROOT,p==='/'?'index.html':decodeURIComponent(p));
  if(!fp.startsWith(ROOT)||fp.includes(path.join('data','db.json'))||['server.js','seed.js'].includes(path.basename(fp)))return send(res,404,{error:'Not found'});
  fs.readFile(fp,(err,data)=>{if(err){ // SPA fallback for /admin etc
      res.writeHead(200,{'Content-Type':MIME['.html'],'Cache-Control':'no-cache'});return res.end(INDEX_HTML)}
    const type=MIME[path.extname(fp)]||'application/octet-stream';
    const cache=type.startsWith('text/html')?'no-cache':'public, max-age=3600';
    if((req.headers['accept-encoding']||'').includes('gzip')&&data.length>2048){const gz=zlib.gzipSync(data);res.writeHead(200,{'Content-Type':type,'Content-Encoding':'gzip','Cache-Control':cache});return res.end(gz)}
    res.writeHead(200,{'Content-Type':type,'Cache-Control':cache});res.end(data)});
  }catch(e){send(res,500,{error:String(e.message||e)})}
}
const server=http.createServer(handler);
if(require.main===module)server.listen(PORT,()=>console.log('Sneakers store http://localhost:'+PORT));
module.exports=handler;module.exports.server=server;

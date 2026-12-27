'use strict';
const c=require('node:crypto'),{promisify}=require('node:util');
const scrypt=promisify(c.scrypt);
const hash=x=>c.createHash('sha256').update(x).digest('hex');
const token=()=>c.randomBytes(32).toString('hex');
const safe=(a,b)=>typeof a==='string'&&typeof b==='string'&&Buffer.byteLength(a)===Buffer.byteLength(b)&&c.timingSafeEqual(Buffer.from(a),Buffer.from(b));
const email=x=>typeof x==='string'&&x.trim().length<=254&&/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(x.trim())?x.trim().toLowerCase():null;
const trialEmail=x=>{const [name,domain]=x.split('@');return (['gmail.com','googlemail.com'].includes(domain)?name.split('+')[0].replace(/\./g,'')+'@gmail.com':x)};
async function password(p){
 if(typeof p!=='string'||p.length<12||p.length>128)throw Error('Password must be 12–128 characters');
 const salt=c.randomBytes(16).toString('hex');return salt+':'+(await scrypt(p,salt,64)).toString('hex');
}
async function verify(p,encoded){
 if(typeof p!=='string'||p.length>128)return false;
 const [salt,digest]=(encoded||'0'.repeat(32)+':'+ '0'.repeat(128)).split(':');
 return safe((await scrypt(p,salt,64)).toString('hex'),digest)&&!!encoded;
}
function seal(secret,key){
 if(!/^[a-f0-9]{64}$/.test(key||''))throw Error('MFA key missing');
 const iv=c.randomBytes(12),cipher=c.createCipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);
 return [iv,cipher.update(secret),cipher.final(),cipher.getAuthTag()].map(b=>b.toString('hex')).join('.');
}
function open(box,key){
 if(!/^[a-f0-9]{64}$/.test(key||''))throw Error('MFA key missing');
 const [iv,data,tail,tag]=box.split('.').map(x=>Buffer.from(x,'hex'));
 const d=c.createDecipheriv('aes-256-gcm',Buffer.from(key,'hex'),iv);d.setAuthTag(tag);
 return Buffer.concat([d.update(Buffer.concat([data,tail])),d.final()]);
}
function otp(secret,step){
 const msg=Buffer.alloc(8);msg.writeBigUInt64BE(BigInt(step));
 const mac=c.createHmac('sha1',secret).update(msg).digest(),offset=mac[mac.length-1]&15;
 return String((mac.readUInt32BE(offset)&0x7fffffff)%1000000).padStart(6,'0');
}
function checkOtp(secret,code,last=-1,now=Date.now()){
 const step=Math.floor(now/30000);
 for(const n of [step,step-1,step+1])if(n>last&&safe(otp(secret,n),code))return n;
 return null;
}
module.exports={hash,token,safe,email,trialEmail,password,verify,seal,open,otp,checkOtp};

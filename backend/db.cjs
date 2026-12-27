'use strict';
let pool;
function getPool(){
 if(!process.env.LABS_DATABASE_URL)throw Error('Database not configured');
 if(!pool)pool=new (require('pg').Pool)({connectionString:process.env.LABS_DATABASE_URL,max:3,connectionTimeoutMillis:5000,statement_timeout:10000});
 return pool;
}
async function tx(fn){
 const client=await getPool().connect();
 try{await client.query('BEGIN');const r=await fn((sql,args=[])=>client.query(sql,args));await client.query('COMMIT');return r;}
 catch(e){await client.query('ROLLBACK');throw e;}finally{client.release();}
}
const query=(sql,args=[])=>getPool().query(sql,args);
module.exports={query,tx};

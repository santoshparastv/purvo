import {socialCatalogSchema} from './social-tasks.js';
import {AsyncLocalStorage} from 'node:async_hooks';
import {readFile, mkdir, chmod} from 'node:fs/promises';
import {dirname} from 'node:path';
import pg from 'pg';

const context=new AsyncLocalStorage();
const safeInteger=value=>{const number=Number(value);if(!Number.isSafeInteger(number))throw Error('Database integer exceeds safe range.');return number;};
pg.types.setTypeParser(20,safeInteger);
pg.types.setTypeParser(1700,safeInteger);
// Query text is internal; values are always passed separately to the driver.
export function postgresSQL(sql){
  let query=sql.replace(/\s+COLLATE NOCASE/g,'').replace(/\bAS ([a-z]\w*[A-Z]\w*)/g,'AS "$1"');
  if(/^INSERT OR IGNORE /i.test(query))query=query.replace(/^INSERT OR IGNORE /i,'INSERT ')+' ON CONFLICT DO NOTHING';
  let index=0;
  return query.replace(/'(?:''|[^'])*'|\?/g,part=>part==='?'?'$'+(++index):part);
}
function prepared(execute,sql){return {
  get:async(...values)=>(await execute(sql,values)).rows[0],
  all:async(...values)=>(await execute(sql,values)).rows,
  run:async(...values)=>{const result=await execute(sql,values);return {changes:result.rowCount,lastInsertRowid:result.lastInsertRowid};}
};}
export async function openDatabase(path,{pool:providedPool}={}){
  if(providedPool||/^postgres(?:ql)?:\/\//.test(path))return openPostgres(path,providedPool);
  if(process.env.VERCEL)throw Error('Vercel requires DATABASE_URL for persistent PostgreSQL storage.');
  if(path!==':memory:')await mkdir(dirname(path),{recursive:true,mode:0o700});
  const {DatabaseSync}=await import('node:sqlite'),raw=new DatabaseSync(path);
  if(path!==':memory:')await chmod(path,0o600);
  let tail=Promise.resolve();
  const db={kind:'sqlite'};
  const exclusive=async(fn)=>{if(context.getStore()?.db===db)return fn();const before=tail;let release;tail=new Promise(r=>release=r);await before;try{return await context.run({db},fn);}finally{release();}};
  db.prepare=sql=>({
    get:(...values)=>exclusive(()=>raw.prepare(sql).get(...values)),
    all:(...values)=>exclusive(()=>raw.prepare(sql).all(...values)),
    run:(...values)=>exclusive(()=>raw.prepare(sql).run(...values))
  });
  db.exec=sql=>exclusive(()=>raw.exec(sql));
  db.transaction=async fn=>{
    if(context.getStore()?.db===db)return fn();
    return exclusive(async()=>{raw.exec('BEGIN IMMEDIATE');try{const result=await fn();raw.exec('COMMIT');return result;}catch(error){raw.exec('ROLLBACK');throw error;}});
  };
  db.close=()=>exclusive(()=>raw.close());
  return db;
}
async function openPostgres(url,providedPool){
  const pool=providedPool||new pg.Pool({connectionString:url,max:3,idleTimeoutMillis:10000,connectionTimeoutMillis:10000,statement_timeout:15000});
  const db={kind:'postgres'};
  pool.on?.('error',()=>console.error('Database connection interrupted.'));
  const execute=async(sql,values=[])=>{
    const current=context.getStore(),client=current?.db===db?current.client:pool;
    return client.query(postgresSQL(sql),values);
  };
  db.prepare=sql=>prepared(execute,sql);
  db.exec=sql=>{
    const current=context.getStore(),client=current?.db===db?current.client:pool;
    return client.query(postgresSQL(sql));
  };
  db.transaction=async fn=>{
    if(context.getStore()?.db===db)return fn();
    const client=await pool.connect();
    try{
      await client.query('BEGIN');
      // Preserve atomic compound rules across instances. Suitable for the initial points beta.
      // This intentionally serializes short transactions; shard locks before large-scale traffic.
      await client.query('SELECT pg_advisory_xact_lock(748821,1)');
      const result=await context.run({db,client},fn);
      await client.query('COMMIT');return result;
    }catch(error){await client.query('ROLLBACK').catch(()=>{});throw error;}finally{client.release();}
  };
  db.close=()=>pool.end();
  try{
    await db.transaction(async()=>{
      const exists=await execute("SELECT to_regclass('public.schema_version') AS version_table");
      if(exists.rows[0].version_table){
        const result=await execute('SELECT MAX(version) AS version FROM schema_version');
        const version=Number(result.rows[0].version);
        if(![6,7,8,9,10,11,12,13,14,15,16,17,18,19,20].includes(version))throw Error('Unsupported PostgreSQL schema version.');
        if(version===6){
          await db.exec(await readFile(new URL('./telegram-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=7 WHERE version=6');
        }
        if(version<8){
          await db.exec(await readFile(new URL('./notification-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=8 WHERE version=7');
        }
        if(version<9){
          await db.exec(await readFile(new URL('./referral-rewards-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=9 WHERE version=8');
        }
        if(version<10){
          await db.exec(await readFile(new URL('./rewarded-ads-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=10 WHERE version=9');
        }
        if(version<11){
          await db.exec(await readFile(new URL('./market-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=11 WHERE version=10');
        }
        if(version<12){
          await db.exec(await readFile(new URL('./growth-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=12 WHERE version=11');
        }
        if(version<13){
          await db.exec(await readFile(new URL('./reward-policy-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=13 WHERE version=12');
        }
        if(version<14){
          await db.exec(await readFile(new URL('./partner-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=14 WHERE version=13');
        }
        if(version<15){
          await db.exec(await readFile(new URL('./partner-google-schema.sql',import.meta.url),'utf8'));
          await execute('UPDATE schema_version SET version=15 WHERE version=14');
        }
        if(version<16){
          await db.exec('ALTER TABLE referral_commissions DROP CONSTRAINT IF EXISTS referral_commissions_rate_percent_check');
          await db.exec('ALTER TABLE referral_commissions ADD CONSTRAINT referral_commissions_rate_percent_check CHECK(rate_percent BETWEEN 1 AND 100)');
          await execute('UPDATE schema_version SET version=16 WHERE version=15');
        }
        if(version<17){
          await db.exec('ALTER TABLE preferences ALTER COLUMN leaderboard SET DEFAULT 1');
          await db.exec('UPDATE preferences SET leaderboard=1 WHERE leaderboard=0 AND settings_revision=0');
          await execute('UPDATE schema_version SET version=17 WHERE version=16');
        }
        if(version<18){await db.exec('CREATE TABLE IF NOT EXISTS telegram_names(user_id TEXT PRIMARY KEY REFERENCES users(id),username TEXT)');await execute('UPDATE schema_version SET version=18 WHERE version=17');}
        if(version<19){await db.exec('CREATE TABLE IF NOT EXISTS spin_pending(user_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,slot INTEGER NOT NULL,points INTEGER NOT NULL,PRIMARY KEY(user_id,day,slot))');await execute('UPDATE schema_version SET version=19 WHERE version=18');}
        if(version<20){await db.exec(socialCatalogSchema);await execute('UPDATE schema_version SET version=20 WHERE version=19');}
      }else{
        const existing=await execute("SELECT to_regclass('public.users') AS users_table");
        if(existing.rows[0].users_table)throw Error('Use an empty database or a reviewed schema migration.');
        const sql=await readFile(new URL('./postgres-schema.sql',import.meta.url),'utf8');
        await context.getStore().client.query(sql);
        await db.exec(await readFile(new URL('./telegram-schema.sql',import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('./notification-schema.sql',import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('./referral-rewards-schema.sql',import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('./rewarded-ads-schema.sql',import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('./market-schema.sql',import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('./growth-schema.sql',import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('./reward-policy-schema.sql',import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('./partner-schema.sql',import.meta.url),'utf8'));
        await db.exec(await readFile(new URL('./partner-google-schema.sql',import.meta.url),'utf8'));
        await db.exec('CREATE TABLE IF NOT EXISTS telegram_names(user_id TEXT PRIMARY KEY REFERENCES users(id),username TEXT)');
        await db.exec('CREATE TABLE IF NOT EXISTS spin_pending(user_id TEXT NOT NULL REFERENCES users(id),day TEXT NOT NULL,slot INTEGER NOT NULL,points INTEGER NOT NULL,PRIMARY KEY(user_id,day,slot))');
        await db.exec(socialCatalogSchema);
        await execute('UPDATE schema_version SET version=20');
      }
    });
    return db;
  }catch(error){await pool.end();throw error;}
}

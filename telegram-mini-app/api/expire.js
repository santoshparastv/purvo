import {callback,drain} from '../src/telegram-expiry.js';
import {openDatabase} from '../src/database.js';
export default callback(async()=>{
 if(process.env.VERCEL_ENV!=='production')return;
 const db=await openDatabase(process.env.DATABASE_URL);
 try{await drain(db,process.env.BOT_TOKEN)}finally{await db.close()}
});

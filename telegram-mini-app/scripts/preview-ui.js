// Isolated local UI preview: no .env loading, Telegram token or production database.
import {createApp} from '../src/server.js';
import {join} from 'node:path';
import {tmpdir} from 'node:os';
const port=Number(process.env.PRUVO_PREVIEW_PORT||3001),origin=`http://localhost:${port}`;
const {server,store}=await createApp({database:join(tmpdir(),'pruvo-miniapp-ui-preview.sqlite'),origin,sandbox:true,botToken:'',production:false});
server.listen(port,'127.0.0.1',()=>console.log(`PRUVO Mini App preview: ${origin} (local sandbox; live bot unchanged)`));
for(const signal of ['SIGINT','SIGTERM'])process.on(signal,()=>server.close(async()=>{await store.close();process.exit(0);}));

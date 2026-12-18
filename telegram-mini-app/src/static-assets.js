import {readFile} from 'node:fs/promises';
import {createHash} from 'node:crypto';
const root=new URL('../',import.meta.url);
export const staticFiles=new Map([
 ...['christmas-gift','friends-gift'].map(name=>['/'+name+'.png',['public/'+name+'.png','image/png']]),
 ['/season.js',['public/season.js','text/javascript']],['/sage.css',['public/sage.css','text/css']],
 ['/', ['public/index.html','text/html']],['/admin',['public/portal.html','text/html']],['/brands',['public/portal.html','text/html']],['/privacy',['public/privacy.html','text/html']],
 ...['app','portal','market-ui','wallet','bounty','rewarded-ad','spin-ad','privacy','username'].map(name=>['/'+name+'.js',['public/'+name+'.js','text/javascript']]),
 ...['styles','portal'].map(name=>['/'+name+'.css',['public/'+name+'.css','text/css']]),
 ['/favicon.svg',['public/favicon.svg','image/svg+xml']],['/pruvo-home-symbol.png',['public/pruvo-home-symbol.png','image/png']],['/pruvo-invite-logo.jpg',['public/pruvo-invite-logo.jpg','image/jpeg']],['/wallet-icon.png',['public/wallet-icon.png','image/png']],
 ['/vendor/tonconnect-ui.min.js',['node_modules/@tonconnect/ui/dist/tonconnect-ui.min.js','text/javascript']]
]);
const cache=new Map();
export async function serveStatic(req,res){
 if(!['GET','HEAD'].includes(req.method))return false;
 const path=new URL(req.url,'http://localhost').pathname;
 const file=staticFiles.get(path);if(!file)return false;
 let asset=cache.get(path);
 if(!asset){const bytes=await readFile(new URL(file[0],root));asset={bytes,etag:'"'+createHash('sha256').update(bytes).digest('hex')+'"'};cache.set(path,asset);}
 res.setHeader('Content-Type',file[1]+(file[1].startsWith('text/')?'; charset=utf-8':''));
 res.setHeader('X-Content-Type-Options','nosniff');
 res.setHeader('Referrer-Policy','no-referrer');
 res.setHeader('Permissions-Policy','camera=(), microphone=(), geolocation=()');
 res.setHeader('Content-Security-Policy',"default-src 'self'; script-src 'self' https://telegram.org https://sad.adsgram.ai; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob: https:; connect-src 'self' https: wss:; media-src 'self' https://*.adsgram.ai blob:; frame-src https://*.adsgram.ai; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors 'self' https://web.telegram.org https://*.telegram.org");
 // Revalidate in the browser; shared caches are scoped to the deployed version.
 res.setHeader('Cache-Control','public, max-age=0, must-revalidate');
 res.setHeader('ETag',asset.etag);
 if(req.headers['if-none-match']===asset.etag){res.statusCode=304;res.end();return true;}
 res.setHeader('Content-Length',asset.bytes.length);res.statusCode=200;
 res.end(req.method==='HEAD'?undefined:asset.bytes);return true;
}

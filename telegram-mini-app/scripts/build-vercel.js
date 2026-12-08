import './prepare-admin.js';
import {mkdir,writeFile,copyFile} from 'node:fs/promises';
import {dirname,join} from 'node:path';
import {staticFiles} from '../src/static-assets.js';
// Copy only explicit public assets. Never include database files, env or source.
await mkdir('vercel-public',{recursive:true});
const aliases={'/':'index.html','/admin':'admin.html','/brands':'brands.html','/privacy':'privacy.html'};
for(const [route,[source]] of staticFiles){
 const destination=join('vercel-public',aliases[route]||route.slice(1));
 await mkdir(dirname(destination),{recursive:true});await copyFile(source,destination);
}
for(const [source,path] of [['public/ads/pruvo-promo.mp4','ads/pruvo-promo.mp4'],['public/pruvo-website-v0.svg','downloads/PRUVO-Website-V0.svg']]){
 const destination=join('vercel-public',path);await mkdir(dirname(destination),{recursive:true});await copyFile(source,destination);
}
await writeFile('vercel-public/robots.txt','User-agent: *\nDisallow: /api/\n');
console.log('Public assets ready for CDN delivery; APIs retain the existing PostgreSQL backend.');

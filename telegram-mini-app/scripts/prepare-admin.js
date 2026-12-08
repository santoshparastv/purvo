import {access,copyFile,lstat,mkdir,unlink} from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {resolve,join} from 'node:path';
const root=fileURLToPath(new URL('../',import.meta.url));
const candidates=[resolve(root,'../admin-site/public'),resolve(root,'../Admin Site/public')];
let source;
for(const candidate of candidates){try{await access(join(candidate,'portal.html'));source=candidate;break;}catch{}}
if(!source)throw new Error('Admin Site source is missing. Include the sibling admin-site directory in the checkout.');
await mkdir(join(root,'public'),{recursive:true});
for(const file of ['portal.html','portal.js','portal.css']){
  const target=join(root,'public',file);
  try{if((await lstat(target)).isSymbolicLink())await unlink(target);}catch(error){if(error.code!=='ENOENT')throw error;}
  await copyFile(join(source,file),target);
}
console.log('Admin assets prepared from shared repository source.');

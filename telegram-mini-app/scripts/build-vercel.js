import './prepare-admin.js';
import {mkdir,writeFile} from 'node:fs/promises';
// Only the allowlisted server handler serves assets; no project/private files are copied here.
await mkdir('vercel-public',{recursive:true});
// Vercel requires a nonempty output directory even when all application routes use a function.
await writeFile('vercel-public/robots.txt','User-agent: *\nDisallow: /api/\n');
console.log('Vercel build ready: Node handler with external PostgreSQL.');

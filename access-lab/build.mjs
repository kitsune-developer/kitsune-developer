import {build} from 'esbuild';
import {copyFile,mkdir} from 'node:fs/promises';

await mkdir('dist', {recursive:true});
await build({
  entryPoints:['src/app.jsx'],
  outdir:'dist',
  assetNames:'[name]',
  loader:{'.woff2':'file'},
  bundle:true, minify:true, target:['es2020'], jsx:'automatic',
  define:{'process.env.NODE_ENV':'"production"'}
});
await copyFile('src/index.html','dist/index.html');

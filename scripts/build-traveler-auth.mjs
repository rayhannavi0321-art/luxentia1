import { build } from 'esbuild';

await build({
  entryPoints: ['src/traveler-auth-client.js'],
  outfile: 'public/traveler-auth.bundle.js',
  bundle: true,
  minify: true,
  target: ['es2022'],
  format: 'iife',
  globalName: 'LuxentiaTravelerAuth',
  legalComments: 'eof',
});
console.log('Built public/traveler-auth.bundle.js');

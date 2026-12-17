// Offline rebuild from the reviewed npm artifact. Never downloads or installs packages.
import {createHash} from 'node:crypto';
import {gzipSync} from 'node:zlib';
import {createRequire} from 'node:module';
import {execFileSync} from 'node:child_process';
import {readFileSync, writeFileSync} from 'node:fs';
import {resolve} from 'node:path';

const archive=readFileSync(resolve(process.argv[2]||'.validation/harper.js-3.2.0.tgz'));
const integrity='TDsvGAavw1G0tDNzAkzDkv2Q/Z0kRSXgA4cJepdiiqJ9AJH2dr68D40W7W5uKiskZES/u3mjfgIdOEXVZCdhtA==';
if(createHash('sha512').update(archive).digest('base64')!==integrity)throw Error('Unexpected Harper archive.');
const require=createRequire(import.meta.url);
const esbuild=require(process.env.ESBUILD_PATH||'esbuild');
if(esbuild.version!=='0.28.2')throw Error('Expected esbuild 0.28.2');
const read=path=>execFileSync(process.platform==='win32'?'tar.exe':'tar',['-xOf','-','package/'+path],
  {input:archive,maxBuffer:32*1024*1024,windowsHide:true});
const license=read('LICENSE').toString().replaceAll('*/','* /');
const wasm=read('dist/harper_wasm_bg.wasm');
const payload=gzipSync(wasm,{level:9}).toString('base64');
const files=new Map([['./index.js',read('dist/index.js').toString()]]);
const glue='./BinaryModule-DMhzYB6c.js';
const source=read('dist/'+glue.slice(2)).toString();
// Use the full engine and supply only the compiled-in bytes. No URL or filesystem loader.
const start=source.indexOf('function getInitInput(binary) {');
const end=source.indexOf('async function loadBinaryUncached(',start);
if(start<0||end<start)throw Error('Harper glue changed.');
files.set(glue,source.slice(0,start)+'function getInitInput(){return inflateQuillWasm();}\n'+source.slice(end));
const result=await esbuild.build({
  stdin:{contents:"import {LocalLinter,createBinaryModuleFromUrl,Dialect} from './index.js'; const binary=createBinaryModuleFromUrl('quill:full','full'); globalThis.createQuillLinter=d=>new LocalLinter({binary,dialect:Dialect[d]});"},
  write:false,format:'iife',platform:'browser',target:'es2022',bundle:true,minify:true,legalComments:'inline',
  plugins:[{name:'verified-harper',setup(build){
    build.onResolve({filter:/.*/},({path})=>{
      if(!files.has(path))throw Error('Unexpected import: '+path);
      return {path,namespace:'archive'};
    });
    build.onLoad({filter:/.*/,namespace:'archive'},({path})=>({contents:files.get(path)}));
  }}]
});
const banner='/*! Harper.js 3.2.0 | Automattic and contributors | https://github.com/Automattic/harper\nModified for Quill: bundle LocalLinter and replace URL loading with offline gzip bytes. Full WASM unchanged.\n';
const code=banner+license+'\n*/\nglobalThis.QuillHarper = function QuillHarper(){\n'+
  "function inflateQuillWasm(){const raw='"+payload+"';const bytes=Uint8Array.fromBase64?Uint8Array.fromBase64(raw):Uint8Array.from(atob(raw),c=>c.charCodeAt(0));"+
  "return new Response(new Blob([bytes]).stream().pipeThrough(new DecompressionStream('gzip'))).arrayBuffer();}\n"+
  result.outputFiles[0].text+'\n};\n';
writeFileSync(new URL('../js/harper.js',import.meta.url),code);
console.log('Harper full WASM',wasm.length,createHash('sha256').update(wasm).digest('hex'));
console.log('js/harper.js',Buffer.byteLength(code),createHash('sha256').update(code).digest('hex'));

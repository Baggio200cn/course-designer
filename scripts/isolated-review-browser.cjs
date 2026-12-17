'use strict';
const assert=require('node:assert/strict');
const path=require('node:path');
// Match the product bundle by default. The alternate build is diagnostic only.
const web=!process.argv.includes('--esbuild');
async function compile(contents){
  const root=path.resolve(__dirname,'..');
  if(!web){
    const bundle=await require('esbuild').build({stdin:{resolveDir:root,loader:'jsx',contents},bundle:true,write:false,
      loader:{'.css':'empty','.webp':'dataurl','.png':'dataurl'},define:{'process.env.NODE_ENV':'"production"'}});
    return bundle.outputFiles[0].text;
  }
  // Use the product's actual CommonJS allowlist, not esbuild's automatic
  // CJS conversion. Only the HTML bootstrap and external API are replaced.
  const {build,normalizePath}=await import('vite');
  const entry=normalizePath(path.join(root,'review-offline-test.jsx'));
  const bundle=await build({
    configFile:path.join(root,'vite.config.web.cjs'),mode:'production',logLevel:'error',
    plugins:[{name:'review-test-entry',enforce:'pre',
      resolveId(id){if(normalizePath(id)===entry)return entry;},
      load(id){if(id===entry)return contents;}
    }],
    build:{write:false,copyPublicDir:false,rollupOptions:{input:entry,output:{inlineDynamicImports:true}}}
  });
  const entryChunk=bundle.output.find(x=>x.isEntry);
  assert(entryChunk&&!entryChunk.imports.length);
  return entryChunk.code;
}

async function workspace(){
  const uiCode=await compile(`
    import React from 'react';
    import {createRoot} from 'react-dom/client';
    import Revision from './src/renderer/src/v2/workbench/RevisionReview.jsx';
    const api=Object.fromEntries(['revisionRead','revisionSuggest','revisionApply','understandTeacherRequest'].map(name=>
      [name+'V2',async p=>window.invokeFixture(name,p)]));
    createRoot(document.getElementById('root')).render(<Revision embedded api={api} {...window.testScope}/>);
  `);
  return uiCode;
}
module.exports={compile,workspace,web};

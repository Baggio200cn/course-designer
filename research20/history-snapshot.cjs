'use strict';
const fs=require('node:fs'),path=require('node:path'),{execFileSync}=require('node:child_process');
const legacy='b4a06ef8a71f5c9857452c7a5ef9237dd1ff0a61',historical='8c88a8750488909fd1229ced214b3a1d6df6163d';
function snapshot(revision){
 if(![legacy,historical].includes(revision))throw Error('UNKNOWN_BUILD');
 const root=fs.mkdtempSync(path.resolve('../../tmp/h20-replay-'));
 const paths=revision===legacy?['research20/*.cjs','src/main/v2','src/main/services','src/shared']:['src/main/services','src/shared'];
 const zip=execFileSync('git',['archive','--format=tar',revision,...paths],{maxBuffer:128*1024*1024});
 execFileSync('tar',['-xf','-','-C',root],{input:zip});
 return root;
}
module.exports={snapshot,legacy,historical};

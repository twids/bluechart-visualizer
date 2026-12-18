/* SPDX-License-Identifier: GPL-3.0-only */
// Run deterministic local suites only. Live chart smoke tests are opt-in.
'use strict';
const fs=require('node:fs');
const path=require('node:path');
const {spawnSync}=require('node:child_process');
const groups=process.argv.slice(2);
const unit=groups.length===0||groups.includes('--unit');
const browser=groups.length===0||groups.includes('--browser');
if(!unit&&!browser)throw Error('Use --unit or --browser');
const tests=fs.readdirSync(__dirname).filter(f=>/^[a-z0-9-]+\.cjs$/.test(f)&&
 !f.endsWith('-smoke.cjs')&&!['run.cjs','fixture.cjs','assets.cjs'].includes(f))
 .filter(f=>f.endsWith('-browser.cjs')?browser:unit)
 .sort((a,b)=>Number(a.endsWith('-browser.cjs'))-Number(b.endsWith('-browser.cjs'))||a.localeCompare(b));
const failed=[];
for(const name of tests){
 const r=spawnSync(process.execPath,[path.join(__dirname,name)],{stdio:'inherit',timeout:150000,windowsHide:true});
 if(r.status!==0){failed.push(name);if(r.error)console.error(r.error.message)}
}
console.log((tests.length-failed.length)+' of '+tests.length+' JavaScript suites passed');
if(failed.length){console.error(failed);process.exitCode=1}

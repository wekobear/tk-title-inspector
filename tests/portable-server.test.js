import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtemp, mkdir, writeFile, cp, rm} from 'node:fs/promises';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';
import {spawn} from 'node:child_process';
import http from 'node:http';
import {once} from 'node:events';

const call = path => new Promise((resolve,reject)=>{const r=http.request({host:'127.0.0.1',port:4179,path},res=>{let body='';res.on('data',b=>body+=b);res.on('end',()=>resolve({status:res.statusCode,headers:res.headers,body}));});r.on('error',reject);r.end();});
const launch=(script)=>spawn(process.execPath,[script,'--no-open'],{cwd:tmpdir(),stdio:['ignore','pipe','pipe']});
const exited=async p=>{let out='';p.stdout.on('data',b=>out+=b);p.stderr.on('data',b=>out+=b);const [code]=await once(p,'exit');return {code,out};};

test('portable server serves only app, handles duplicate builds and rejects foreign servers',async()=>{
 const root=await mkdtemp(join(tmpdir(),'portable 测试 '));const script=join(root,'server/server.mjs');let p, foreign;
 try {
  await mkdir(join(root,'server'));await mkdir(join(root,'app'));
  await cp(resolve('packaging/server/server.mjs'),script);
  await writeFile(join(root,'release.json'),JSON.stringify({appId:'tk-title-inspector',buildId:'test-build'}));
  await writeFile(join(root,'app/index.html'),'hello');await writeFile(join(root,'app/a.js'),'export {}');await writeFile(join(root,'app/a.csv'),'a,b');await writeFile(join(root,'app/a.xlsx'),'xlsx');
  p=launch(script);let start='';p.stdout.on('data',b=>start+=b);for(let i=0;i<100&&!start.includes('已启动');i++)await new Promise(r=>setTimeout(r,30));assert.match(start,/已启动/);
  assert.equal((await call('/?query=1')).body,'hello');assert.match((await call('/a.js')).headers['content-type'],/javascript/);assert.match((await call('/a.csv')).headers['content-type'],/text\/csv/);assert.match((await call('/a.xlsx')).headers['content-type'],/spreadsheet/);
  const head=await new Promise((resolve,reject)=>{const r=http.request({host:'127.0.0.1',port:4179,path:'/',method:'HEAD'},res=>{let body='';res.on('data',b=>body+=b);res.on('end',()=>resolve({body,headers:res.headers}));});r.on('error',reject);r.end();});assert.equal(head.body,'');assert.equal(head.headers['content-length'],'5');
  for(const path of ['/missing','/server/server.mjs','/runtime/node','/%2e%2e/release.json','/..%2frelease.json','/%5c..%5crelease.json','/']) if(path!=='/') assert.equal((await call(path)).status,404);
  const same=await exited(launch(script));assert.equal(same.code,0);assert.match(same.out,/相同版本/);
  await writeFile(join(root,'release.json'),JSON.stringify({appId:'tk-title-inspector',buildId:'other'}));const different=await exited(launch(script));assert.equal(different.code,1);assert.match(different.out,/不同版本/);
  p.kill();await once(p,'exit');p=null;
  foreign=http.createServer((_,res)=>res.end('foreign')).listen(4179,'127.0.0.1');await once(foreign,'listening');const collision=await exited(launch(script));assert.equal(collision.code,1);assert.match(collision.out,/其他服务/);
  await new Promise(r=>foreign.close(r)); foreign=http.createServer((_,res)=>res.end('x'.repeat(5000))).listen(4179,'127.0.0.1'); await once(foreign,'listening'); const oversized=await exited(launch(script)); assert.equal(oversized.code,1); assert.match(oversized.out,/其他服务/);
 } finally {if(p){p.kill();await once(p,'exit');}if(foreign)await new Promise(r=>foreign.close(r));await rm(root,{recursive:true,force:true});}
});

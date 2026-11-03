import assert from 'node:assert/strict';
import {spawnSync} from 'node:child_process';
import {mkdtempSync, readFileSync, rmSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {Script, createContext} from 'node:vm';
import test from 'node:test';
import {materializeStandaloneDistribution} from '../../../src/distribution.mjs';
import {COMPANION_RUNTIME_SOURCE_OPTIONS} from '../../../src/product.mjs';

const source = readFileSync(new URL('../scripts/canary.mjs', import.meta.url), 'utf8');
function fixture() {
  const start = 'const EXPECTED = ', end = '\nawait new Promise((resolveValue, reject) => {';
  assert.equal(source.split(start).length, 2);
  assert.equal(source.split(end).length, 2);
  const prefix = source.slice(source.indexOf(start), source.indexOf(end));
  let handler;
  const context = createContext({assert, Buffer,
    createServer(callback) { handler = callback; return Object.freeze({}); }},
  {codeGeneration:{strings:false,wasm:false}});
  const state = new Script(prefix+'\n({requests:()=>requests})', {filename:'are:canary-response-budget'})
    .runInContext(context,{timeout:1000});
  assert.equal(typeof handler,'function');
  return {requests:state.requests, async serve({method='POST',body={tools:[]},poison=false}={}) {
    let reads=0;
    const req={method,async *[Symbol.asyncIterator]() {reads++;if(poison)throw Error('body-must-not-be-read');
      yield Buffer.from(typeof body==='string'?body:JSON.stringify(body));}};
    const response={status:null,payload:null,writeHead(status) {this.status=status;return this;},
      end(payload) {this.payload=payload??'';return this;}};
    await handler(req,response);
    return {status:response.status,payload:response.payload,reads};
  }};
}

test('the actual canary handler serves its first zero-tool fixture response without any listener or DSH',async()=>{
  const h=fixture(),r=await h.serve();
  assert.equal(h.requests(),1);assert.equal(r.status,200);assert.equal(r.reads,1);
  assert.match(r.payload,/ARE DSH adapter canary OK/);assert.match(r.payload,/\[DONE\]/);
});

test('second and later POST attempts are refused before body read or another model response',async()=>{
  const h=fixture();await h.serve();
  for(const poison of [true,false]) {
    const r=await h.serve({poison});
    assert.equal(r.status,429);assert.equal(r.payload,'');assert.equal(r.reads,0);
  }
  assert.equal(h.requests(),3,'attempt accounting is not disguised as accepted-response accounting');
});

test('a malformed first attempt cannot recover or replenish the one-response allowance',async()=>{
  const h=fixture();await assert.rejects(h.serve({body:'{'}),error=>error?.name==='SyntaxError');
  assert.equal(h.requests(),1);
  const r=await h.serve();assert.equal(r.status,429);assert.equal(r.payload,'');assert.equal(r.reads,0);
});

test('unsupported methods do not read bodies or consume the one POST slot',async()=>{
  const h=fixture(),r=await h.serve({method:'GET',poison:true});
  assert.equal(r.status,404);assert.equal(r.payload,'');assert.equal(r.reads,0);assert.equal(h.requests(),0);
  assert.equal((await h.serve()).status,200);assert.equal(h.requests(),1);
});

test('zero-tool and exactly-one-attempt native acceptance assertions remain required',async()=>{
  const h=fixture();await assert.rejects(h.serve({body:{tools:[{name:'forbidden'}]}}));
  assert.equal(h.requests(),1);assert.equal((await h.serve()).status,429);
  assert.match(source,/assert\.equal\(requests, 1\)/);
  assert.match(source,/assert\.equal\(result\.completed\.turn\.status, "completed"\)/);
  assert.match(source,/assert\.deepEqual\(body\.tools \?\? \[\], \[\]/);
});

test('portable source copy retains the actual budget handler and refuses copied budget corruption without DSH',()=>{
  const home=mkdtempSync(join(tmpdir(),'are-canary-response-budget-copy-'));
  try {
    const copied=materializeStandaloneDistribution(join(home,'distribution'),COMPANION_RUNTIME_SOURCE_OPTIONS);
    const adapter=join(copied.output_root,'cyberAlchemy-v2/implementation/agent-reasoning-engine/packages/dsh-gateway-backend-adapter');
    const path=join(adapter,'scripts/canary.mjs');
    assert.equal(readFileSync(path,'utf8'),source);
    const env={...process.env};delete env.NODE_OPTIONS;delete env.NODE_PATH;delete env.NODE_TEST_CONTEXT;
    // Select only the five handler cases, not this copy case: no recursive
    // extraction. The copied module reads only its own relative script.
    const run=()=>spawnSync(process.execPath,['--test','--test-reporter=tap',
      '--test-name-pattern=^(the actual canary|second and later|a malformed first|unsupported methods|zero-tool and exactly-one)',
      join(adapter,'test/canary-response-budget.test.mjs')],{cwd:adapter,env,encoding:'utf8',timeout:15000,maxBuffer:128*1024});
    const correct=run();assert.equal(correct.status,0,correct.stderr+correct.stdout);
    assert.match(correct.stdout,/# pass 5/);assert.match(correct.stdout,/# fail 0/);
    assert.equal(source.split('if (requests > 1)').length,2);
    writeFileSync(path,source.replace('if (requests > 1)','if (requests > 99)'));
    assert.notEqual(run().status,0,'a copied weakened cap must fail the same actual-handler tests');
  } finally {rmSync(home,{recursive:true,force:true});}
});

// Open Questions: exact source successors and fresh native authority precede
// real canary acceptance. No provider, DSH, socket or HTTP server runs here.

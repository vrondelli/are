import test from 'node:test';import assert from 'node:assert/strict';
import {digestValue} from '../src/canonical.mjs';
import {EMPTY_THREAD_NAME,emptyThreadRetentionKey,emptyThreadRetentionParams,isKnownEmptyThreadRetention,
  validEmptyThreadResumeParams,isKnownEmptyThreadResume} from '../src/empty-thread-retention.mjs';
import {createCodexHostMethodPolicy} from '../src/host-method-policy.mjs';
function rows(){
  const response={id:'client-id',result:{thread:{id:'owned'}}};
  const m={request_key:'creation',request_digest:digestValue('original'),thread_id:'owned',response_digest:digestValue('native-channel-response')};
  const creation={method:'thread/start',request_key:'creation',status:'complete',generated:false,binding_digest:m.request_digest,
    response,response_digest:digestValue(response),creation_acceptance:{...m,acceptance_digest:digestValue(m)}};
  const named={method:'thread/name/set',request_key:emptyThreadRetentionKey('creation'),status:'complete',generated:false,
    thread_ref:'backend-thread:'+digestValue('owned'),binding_digest:digestValue({method:'thread/name/set',params:emptyThreadRetentionParams('owned')}),
    response:{id:'name-client',result:{}}};named.response_digest=digestValue(named.response);return {creation,named};
}
test('known naming joins sealed original creation and exact metadata write without equating channel IDs',()=>{
  const {creation,named}=rows();assert.equal(isKnownEmptyThreadRetention(named,[creation,named]),true);
  assert.notEqual(creation.response_digest,creation.creation_acceptance.response_digest);
  assert.equal(emptyThreadRetentionKey('x'.repeat(256)).length<=256,true);
});
for(const [name,patch] of Object.entries({unknown:{status:'outcome-unknown'},pending:{status:'pending'},generated:{generated:true},
  foreign:{thread_ref:'backend-thread:'+digestValue('foreign')},changed_key:{request_key:'another'},renamed:{binding_digest:digestValue({method:'thread/name/set',params:{threadId:'owned',name:'Different'}})},
  result_payload:{response:{id:'name-client',result:{synthetic:true}}},rejected:{response:{id:'name-client',error:{code:-1}}},modified_response:{response_digest:digestValue('changed')},other_method:{method:'thread/metadata/update'}}))
  test('retention history refuses '+name,()=>{const {creation,named}=rows();assert.equal(isKnownEmptyThreadRetention({...named,...patch},[creation,named]),false);});
test('missing, duplicate, rejected, incomplete or foreign creation cannot qualify metadata',()=>{
  const {creation,named}=rows();for(const list of [[],[creation,creation],[{...creation,status:'pending'}],
    [{...creation,response:{error:{code:-1}}}], [{...creation,creation_acceptance:{...creation.creation_acceptance,thread_id:'other'}}]])
    assert.equal(isKnownEmptyThreadRetention(named,list),false);
  let called=0;const bad={...named};Object.defineProperty(bad,'method',{get(){called++;return 'thread/name/set';}});
  assert.equal(isKnownEmptyThreadRetention(bad,[creation]),false);assert.equal(called,0);
});
test('existing native naming surface closes unknown overrides and unbounded/control-filled names',()=>{
  const policy=createCodexHostMethodPolicy({observed_codex_version:'codex-cli 0.162.0-alpha.17.2'});
  const p=params=>policy.codexGatewayLifecycleParameterPosture({method:'thread/name/set',params});
  assert.equal(p(emptyThreadRetentionParams('owned')).kind,'admitted');
  for(const params of [{threadId:'owned'}, {threadId:'owned',name:''},{threadId:'owned',name:' '+EMPTY_THREAD_NAME},
    {threadId:'owned',name:'x'.repeat(257)},{threadId:'owned',name:'line\nbreak'},
    {...emptyThreadRetentionParams('owned'),sandbox:'danger-full-access'}, {...emptyThreadRetentionParams('owned'),future:true}])
    assert.equal(p(params).kind,'rejected');
});
test('known empty Resume retains exact original naming/creation and zero native turns',()=>{
  const {creation,named}=rows(),params={threadId:'owned',approvalPolicy:'on-request',sandbox:'read-only'};
  const response={id:'resume-client',result:{thread:{id:'owned',name:EMPTY_THREAD_NAME,turns:[]}}};
  const resume={method:'thread/resume',status:'complete',generated:false,thread_ref:named.thread_ref,
    binding_digest:digestValue({method:'thread/resume',params}),response,response_digest:digestValue(response)};
  assert.equal(validEmptyThreadResumeParams(params),true);
  assert.equal(isKnownEmptyThreadResume(resume,[creation,named,resume]),true);
  for(const patch of [{status:'outcome-unknown'},{generated:true},{response_digest:digestValue('changed')},
    {binding_digest:digestValue({method:'thread/resume',params:{...params,sandbox:'workspace-write'}})},
    {thread_ref:'backend-thread:'+digestValue('foreign')},{method:'thread/fork'}])
    assert.equal(isKnownEmptyThreadResume({...resume,...patch},[creation,named,resume]),false);
  for(const thread of [{id:'foreign',name:EMPTY_THREAD_NAME,turns:[]},
    {id:'owned',name:'Other',turns:[]},{id:'owned',name:EMPTY_THREAD_NAME},
    {id:'owned',name:EMPTY_THREAD_NAME,turns:[{id:'unmodeled'}]}]){
    const changed={id:'resume-client',result:{thread}};
    assert.equal(isKnownEmptyThreadResume({...resume,response:changed,response_digest:digestValue(changed)},[creation,named]),false);
  }
  assert.equal(isKnownEmptyThreadResume(resume,[named]),false);
  for(const p of [{...params,extra:true},{...params,approvalPolicy:'untrusted'},{...params,sandbox:'danger-full-access'},
    {...params,threadId:' owned'}])assert.equal(validEmptyThreadResumeParams(p),false);
  let called=0;const accessor={...params};Object.defineProperty(accessor,'threadId',{get(){called++;return 'owned';}});
  assert.equal(validEmptyThreadResumeParams(accessor),false);assert.equal(called,0);
});

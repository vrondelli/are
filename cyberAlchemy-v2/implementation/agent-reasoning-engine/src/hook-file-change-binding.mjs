import {existsSync, lstatSync, realpathSync} from 'node:fs';
import {dirname, isAbsolute, relative, resolve, sep} from 'node:path';
import {digestValue, freezeResult} from '../packages/codex-app-server-wrapper/src/canonical.mjs';
import {checkoutRoot} from './prompt-hook.mjs';

const inside = (root, path) => {const rel=relative(root,path);return rel!== '..' && !rel.startsWith(`..${sep}`) && !isAbsolute(rel);};
const fail = () => {throw new Error('hook.file-change-binding-refused');};
function canonicalTarget(cwd, path, root) {
  if (!path || path.trim() !== path || path.includes('\0') || path.includes('\\') || isAbsolute(path)) fail();
  const target=resolve(cwd,path);if(!inside(root,target) || target===root)fail();
  let ancestor=target;
  while(!existsSync(ancestor)){
    // Dangling symlinks are not ordinary missing destinations.
    try{if(lstatSync(ancestor).isSymbolicLink())fail();}catch(error){if(error.code!=='ENOENT')fail();}
    ancestor=dirname(ancestor);
  }
  if(lstatSync(ancestor).isSymbolicLink() || !inside(root,realpathSync(ancestor)))fail();
  if(ancestor!==target && !lstatSync(ancestor).isDirectory())fail();
  if(existsSync(target) && !lstatSync(target).isFile())fail();
  return resolve(realpathSync(ancestor),relative(ancestor,target));
}
// Exact target derivation for a bounded apply_patch subset, not a shell parser,
// execution permission, rollback proof or a claim of universal tool coverage.
export function bindHookFileChange({event,request,binding_digest}, root=checkoutRoot) {
  if(event?.tool_name!=='apply_patch')return null;
  const input=event.tool_input;
  if(!input || Object.keys(input).join(',')!=='command' || typeof input.command!=='string'
    || Buffer.byteLength(input.command)>65536 || input.command.includes('\r'))fail();
  const lines=input.command.split('\n');if(lines.at(-1)==='')lines.pop();
  if(lines.shift()!=='*** Begin Patch' || lines.pop()!=='*** End Patch' || lines.length===0)fail();
  const cwd=realpathSync(event.cwd),canonicalRoot=realpathSync(root);if(!inside(canonicalRoot,cwd))fail();
  const paths=[];let action=null,body=0,moved=false,ended=false;
  for(const line of lines){
    const header=/^\*\*\* (Add|Update|Delete) File: (.+)$/.exec(line);
    if(header){
      if(action && action!=='Delete' && body===0)fail();
      action=header[1];body=0;moved=false;ended=false;paths.push(canonicalTarget(cwd,header[2],canonicalRoot));continue;
    }
    if(!action)fail();
    if(line.startsWith('*** Move to: ')){
      if(action!=='Update' || body!==0 || moved)fail();moved=true;paths.push(canonicalTarget(cwd,line.slice(13),canonicalRoot));continue;
    }
    if(action==='Delete' || ended)fail();
    if(action==='Add'){if(!line.startsWith('+'))fail();}
    else if(line==='*** End of File'){ended=true;continue;}
    else if(!(line.startsWith('@@') || ['+','-',' '].includes(line[0])))fail();
    body++;
  }
  if(action!=='Delete' && body===0)fail();
  const confirmed=request.request.continuation_context?.handoff?.next_action;
  if(!confirmed || !confirmed.scope.requested_effects.includes('persistent-mutation'))fail();
  const targetRefs=[];
  for(const path of [...new Set(paths)]){
    const selector=confirmed.scope.target_refs.find(ref=>{
      if(typeof ref!=='string')return false;
      const selected=resolve(canonicalRoot,ref);if(!inside(canonicalRoot,selected))return false;
      if(!existsSync(selected))return selected===path;
      if(lstatSync(selected).isSymbolicLink() || realpathSync(selected)!==selected)return false;
      return lstatSync(selected).isDirectory()?inside(selected,path):selected===path;
    });
    if(selector===undefined)fail();targetRefs.push(selector);
  }
  const scope=request.request.continuation_context.handoff.next_action.scope;
  return freezeResult({method:'item/fileChange/requestApproval',item_id:event.tool_use_id,
    proposal:{tool_name:event.tool_name,tool_input:input,actual_target_paths:[...new Set(paths)].sort(),
      target_refs:[...new Set(targetRefs)].sort(),continuation_scope_digest:digestValue(scope),
      originating_binding_digest:binding_digest,tool_event_digest:digestValue(event)},
    metadata:{effect_classes:['persistent-mutation'],reversible:false,owner_gate_ref:confirmed.authorization_ref}});
}

// Compatibility surface: the generic sampler belongs to shared ARE,not UI.
export * from '../../../src/linux-resource-observation.mjs';
import {measureLinuxResources,parseResourceArguments} from '../../../src/linux-resource-observation.mjs';
import {resolve} from 'node:path';
import {pathToFileURL} from 'node:url';

if(process.argv[1] && import.meta.url===pathToFileURL(resolve(process.argv[1])).href){
  try{console.log(JSON.stringify(await measureLinuxResources(parseResourceArguments(process.argv.slice(2)))));}
  catch(error){
    console.log(JSON.stringify({schema_version:'are.linux-resource-observation/v1',ok:false,
      reason_code:typeof error.code==='string' && error.code.startsWith('resource.')?error.code:'resource.read-failed',
      budget_verdict:'not-evaluated',installed_qualification:false,whole_product_qualified:false,authority_effect:'none'}));
    process.exitCode=2;
  }
}
// Open Questions: product budgets,full-composition/native OS qualification and
// true peak heap remain in the finishing roadmap. This wrapper grants no effects.

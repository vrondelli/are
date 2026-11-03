import {createHash} from "node:crypto";

function sha256(value) { return createHash("sha256").update(value).digest("hex"); }
function text(value, field) { if (typeof value !== "string" || !value) throw new TypeError(`${field} is required.`); return value; }
function freeze(value) { if (!value || typeof value !== "object" || Object.isFrozen(value)) return value; Object.freeze(value); for (const child of Object.values(value)) freeze(child); return value; }

function finalText(provider, response) {
  if (provider === "openai") {
    if (typeof response?.output_text === "string" && response.output_text) return response.output_text;
    const joined = (response?.output ?? []).flatMap((item) => item?.content ?? []).filter((part) => part?.type === "output_text" && typeof part.text === "string").map((part) => part.text).join("");
    if (joined) return joined;
  }
  if (provider === "anthropic") {
    const joined = (response?.content ?? []).filter((part) => part?.type === "text" && typeof part.text === "string").map((part) => part.text).join("");
    if (joined) return joined;
  }
  if (provider === "google") {
    const value = typeof response?.text === "function" ? response.text() : response?.text;
    if (typeof value === "string" && value) return value;
    const joined = (response?.candidates?.[0]?.content?.parts ?? []).filter((part) => typeof part?.text === "string").map((part) => part.text).join("");
    if (joined) return joined;
  }
  throw new Error("MODEL_RESPONSE_FINAL_BYTES_MISSING");
}

function usage(provider, response) {
  if (provider === "openai") return {input_tokens: response?.usage?.input_tokens ?? null, output_tokens: response?.usage?.output_tokens ?? null, cache_read_tokens: response?.usage?.input_tokens_details?.cached_tokens ?? null, cache_write_tokens: null};
  if (provider === "anthropic") return {input_tokens: response?.usage?.input_tokens ?? null, output_tokens: response?.usage?.output_tokens ?? null, cache_read_tokens: response?.usage?.cache_read_input_tokens ?? null, cache_write_tokens: response?.usage?.cache_creation_input_tokens ?? null};
  return {input_tokens: response?.usageMetadata?.promptTokenCount ?? null, output_tokens: response?.usageMetadata?.candidatesTokenCount ?? null, cache_read_tokens: response?.usageMetadata?.cachedContentTokenCount ?? null, cache_write_tokens: null};
}

export function createNativeSdkModelTransport({provider, client, model, transport_id = `native-${provider}`, maximum_output_tokens = 4096} = {}) {
  if (!new Set(["openai", "anthropic", "google"]).has(provider)) throw new TypeError("provider is unsupported.");
  if (!client || typeof client !== "object") throw new TypeError("client is required.");
  const modelId = text(model, "model");
  if (!Number.isSafeInteger(maximum_output_tokens) || maximum_output_tokens < 1) throw new TypeError("maximum_output_tokens is invalid.");
  return freeze({kind: `native-${provider}`, transport_id, async generate({prompt, run_id}) {
    const exactPrompt = text(prompt, "prompt");
    let response;
    if (provider === "openai") {
      if (typeof client.responses?.create !== "function") throw new TypeError("OpenAI SDK client is invalid.");
      response = await client.responses.create({model: modelId, input: exactPrompt, max_output_tokens: maximum_output_tokens});
    } else if (provider === "anthropic") {
      if (typeof client.messages?.create !== "function") throw new TypeError("Anthropic SDK client is invalid.");
      response = await client.messages.create({model: modelId, max_tokens: maximum_output_tokens, messages: [{role: "user", content: exactPrompt}]});
    } else {
      if (typeof client.models?.generateContent !== "function") throw new TypeError("Google SDK client is invalid.");
      response = await client.models.generateContent({model: modelId, contents: exactPrompt, config: {maxOutputTokens: maximum_output_tokens}});
    }
    const final_bytes = finalText(provider, response);
    return freeze({final_bytes, receipt: {schema_version: "are.model-turn-transport-receipt/v1", transport_kind: `native-${provider}`, transport_id, run_id, provider, model: modelId, provider_request_id: response?._request_id ?? response?.id ?? response?.responseId ?? null, usage: usage(provider, response), prompt_sha256: sha256(exactPrompt), final_bytes_sha256: sha256(final_bytes), live_model_invoked: true, authority_effect: "none"}});
  }});
}

export function createOpenAINativeModelTransport(options) { return createNativeSdkModelTransport({...options, provider: "openai"}); }
export function createAnthropicNativeModelTransport(options) { return createNativeSdkModelTransport({...options, provider: "anthropic"}); }
export function createGoogleNativeModelTransport(options) { return createNativeSdkModelTransport({...options, provider: "google"}); }

/** Explicit direct-inference seam. Legacy coding transports remain unchanged;
 * this selected path requires enforceable SDK retry/timeout/abort controls.
 * It executes no tools and does not own Auth, disclosure, paid budget or retry.
 * Open Questions: Craft reference implementation/native/model/README.md. */
export function createOpenAIInferenceTransport({client,model='gpt-6-luna',embedding_model='text-embedding-3-small',dimensions=1536,timeout_ms=30000,maximum_output_tokens=4096}={}) {
  if(model!=='gpt-6-luna'||embedding_model!=='text-embedding-3-small'||dimensions!==1536||!Number.isSafeInteger(timeout_ms)||timeout_ms<1||timeout_ms>300000||!Number.isSafeInteger(maximum_output_tokens)||maximum_output_tokens<1||maximum_output_tokens>128000)throw new Error('INFERENCE_TARGET_UNSUPPORTED');
  if(typeof client?.withOptions!=='function')throw new Error('INFERENCE_CLIENT_CONTROLS_REQUIRED');
  const controlled=client.withOptions({maxRetries:0,timeout:timeout_ms});
  if(controlled?.maxRetries!==0||controlled?.timeout!==timeout_ms||controlled?.baseURL!=='https://api.openai.com/v1'||typeof controlled.responses?.create!=='function'||typeof controlled.embeddings?.create!=='function')throw new Error('INFERENCE_CLIENT_CONTROLS_REQUIRED');
  const count=v=>Number.isSafeInteger(v)&&v>=0?v:null;
  const normalizeUsage=(response,embedding=false)=>{
    const u=response?.usage;let input=count(embedding?u?.prompt_tokens:u?.input_tokens),output=embedding?(input===null?null:0):count(u?.output_tokens);
    if(embedding&&u?.total_tokens!==undefined&&count(u.total_tokens)!==input)input=null;
    const cached=count(u?.input_tokens_details?.cached_tokens),reasoning=count(u?.output_tokens_details?.reasoning_tokens);
    return freeze({input_tokens:input,output_tokens:output,cache_read_tokens:cached!==null&&input!==null&&cached<=input?cached:null,reasoning_tokens:reasoning!==null&&output!==null&&reasoning<=output?reasoning:null,accounting:'input-includes-cached;output-includes-reasoning'});
  };
  const checkSignal=signal=>{if(!(signal instanceof AbortSignal))throw new Error('INFERENCE_ABORT_SIGNAL_REQUIRED');if(signal.aborted)throw new Error('INFERENCE_CANCELLED');};
  return freeze({abi:'are.direct-inference-transport/v1',kind:'direct-inference',provider:'openai',model,embedding_model,dimensions,controls:{maxRetries:0,timeout_ms,tools:false,store:false},
    async invoke({operation,prompt,result_schema,signal,max_output_tokens=maximum_output_tokens,tools=[],store=false,stream=false}) {
      if(!['text.generate','text.structured','vector.embed'].includes(operation)||!Array.isArray(tools)||tools.length||store!==false||stream!==false)throw new Error('INFERENCE_CAPABILITY_UNSUPPORTED');
      checkSignal(signal);const input=text(prompt,'prompt');if(Buffer.byteLength(input)>1048576)throw new Error('INFERENCE_INPUT_BOUND');
      if(!Number.isSafeInteger(max_output_tokens)||max_output_tokens<1||max_output_tokens>maximum_output_tokens)throw new Error('INFERENCE_OUTPUT_BOUND');
      let response;
      try {
        const options={maxRetries:0,timeout:timeout_ms,signal};
        if(operation==='vector.embed')response=await controlled.embeddings.create({model:embedding_model,input,dimensions,encoding_format:'float'},options);
        else {
          const request={model,input,max_output_tokens,tools:[],tool_choice:'none',store:false,stream:false};
          if(operation==='text.structured'){
            if(!result_schema||typeof result_schema!=='object'||Array.isArray(result_schema))throw new Error('INFERENCE_SCHEMA_REQUIRED');
            request.text={format:{type:'json_schema',name:'craft_business_result',strict:true,schema:result_schema}};
          }
          response=await controlled.responses.create(request,options);
        }
        checkSignal(signal);
      }catch(error){if(error?.message==='INFERENCE_SCHEMA_REQUIRED')throw error;return freeze({kind:signal.aborted?'unknown':Number.isInteger(error?.status)?'unavailable':'unknown',reason:signal.aborted?'cancelled':'transport',usage:normalizeUsage(null),response_id:null});}
      const base={usage:normalizeUsage(response,operation==='vector.embed'),response_id:typeof response?._request_id==='string'?response._request_id:typeof response?.id==='string'?response.id:null};
      if(operation==='vector.embed'){
        const vector=response?.data?.length===1&&response.data[0]?.index===0?response.data[0]?.embedding:null;
        if(response?.model!==embedding_model||!Array.isArray(vector)||vector.length!==dimensions||vector.some(v=>typeof v!=='number'||!Number.isFinite(v)))return freeze({kind:'invalid',reason:'embedding-contract',...base});
        return freeze({kind:'candidate',vector:vector.map(v=>v===0?0:v),model:embedding_model,dimensions,...base});
      }
      if(response?.model!==undefined&&response.model!==model)return freeze({kind:'invalid',reason:'response-model-mismatch',...base});
      const output=Array.isArray(response?.output)?response.output:[];
      if(output.some(item=>!['message','reasoning'].includes(item?.type)))return freeze({kind:'invalid',reason:'unexpected-tool-output',...base});
      if(output.some(item=>(item?.content??[]).some(part=>part?.type==='refusal')))return freeze({kind:'refusal',reason:'provider-refusal',...base});
      if(response?.status==='incomplete')return freeze({kind:'incomplete',reason:'provider-incomplete',...base});
      if(response?.status!=='completed')return freeze({kind:'unavailable',reason:'provider-not-completed',...base});
      let final_bytes;try{final_bytes=finalText('openai',response);}catch{return freeze({kind:'invalid',reason:'final-bytes-missing',...base});}
      if(Buffer.byteLength(final_bytes)>1048576)return freeze({kind:'invalid',reason:'output-bound',...base});
      return freeze({kind:'candidate',final_bytes,...base});
    }
  });
}

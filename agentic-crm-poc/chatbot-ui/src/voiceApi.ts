import {AgentRequestError} from './agentApi';
export type VoiceAvailability={available:boolean;reason:string|null;language:'en';composer:'CONTEXTUAL';maxSeconds:30;maxBytes:number;experimental:true;modelId?:string;modelSha256?:string};
export type VoiceTranscript={utteranceId:string;contextVersion:number;composer:'CONTEXTUAL';transcript:string;language:'en';audioDurationMs:number;processingMs:number;recognizer:string;modelId:string;modelSha256:string;correlationId:string};
async function response(request:Promise<Response>):Promise<unknown>{
  let result:Response;try{result=await request;}catch{throw new AgentRequestError('Voice request was interrupted. Type your request or record again.',0,'VOICE_NETWORK');}
  const body=await result.json().catch(()=>({}));
  if(!result.ok)throw new AgentRequestError(typeof body.message==='string'?body.message:'Voice input is unavailable. Use typing.',result.status,body.code,result.headers.get('X-Correlation-Id')??undefined);
  return body;
}
export async function voiceAvailability(signal:AbortSignal):Promise<VoiceAvailability>{
 const value=await response(fetch('/api/voice/availability',{credentials:'same-origin',cache:'no-store',signal}));
 if(!value||typeof value!=='object'||!('available' in value)||typeof value.available!=='boolean')throw new AgentRequestError('Voice input is unavailable. Use typing.',0);
 return value as VoiceAvailability;
}
export async function transcribeVoice(audio:Blob,utterance:string,context:number,signal:AbortSignal):Promise<VoiceTranscript>{
 const combined=AbortSignal.any([signal,AbortSignal.timeout(28000)]);
 const value=await response(fetch('/api/voice/transcriptions',{method:'POST',credentials:'same-origin',cache:'no-store',headers:{'Content-Type':'audio/wav','X-Voice-Utterance-Id':utterance,'X-Workspace-Context-Version':String(context),'X-Voice-Composer':'CONTEXTUAL'},body:audio,signal:combined}));
 if(!value||typeof value!=='object')throw new AgentRequestError('Invalid voice result. Record again.',0);
 const v=value as VoiceTranscript;
 if(v.utteranceId!==utterance||v.contextVersion!==context||v.composer!=='CONTEXTUAL'||v.language!=='en'||typeof v.transcript!=='string'||!v.transcript.trim()||v.transcript.length>4000||/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ud800-\udfff]/u.test(v.transcript))throw new AgentRequestError('Recording no longer matches this composer. Record again.',409,'VOICE_CONTEXT_CHANGED');
 return v;
}
export function cancelVoice(utterance:string):void{
 void fetch('/api/voice/transcriptions/'+utterance+'/cancel',{method:'POST',credentials:'same-origin',cache:'no-store',keepalive:true}).catch(()=>{});
}

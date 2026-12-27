import {useEffect,useRef,useState} from 'react';
import {AgentRequestError} from './agentApi';
import {beginVoiceCapture,captureSupported,type VoiceCapture} from './voiceCapture';
import {cancelVoice,transcribeVoice,voiceAvailability,type VoiceAvailability} from './voiceApi';
import {getWorkspace,type WorkspaceContext} from './workspaceApi';
import './voice.css';
type Phase='idle'|'permission'|'recording'|'transcribing'|'review';
type Props={active:boolean;disabled:boolean;contextVersion:number|undefined;hasTypedText:boolean;onApply:(text:string,mode:'append'|'replace')=>boolean;onBusy:(busy:boolean)=>void;onExpired:(error:AgentRequestError)=>void;onScopeVerified:(scope:WorkspaceContext)=>void};
export function VoiceInput({active,disabled,contextVersion,hasTypedText,onApply,onBusy,onExpired,onScopeVerified}:Props){
 const[phase,setPhase]=useState<Phase>('idle'),[seconds,setSeconds]=useState(0),[transcript,setTranscript]=useState(''),[error,setError]=useState(''),[notice,setNotice]=useState(''),[availability,setAvailability]=useState<VoiceAvailability|null>(null),[applying,setApplying]=useState(false);
 const generation=useRef(0),controller=useRef<AbortController|null>(null),capture=useRef<VoiceCapture|null>(null),utterance=useRef<string|null>(null),stopping=useRef(false),phaseRef=useRef<Phase>('idle');
 const finishRef=useRef<()=>void>(()=>{}),applyRef=useRef(onApply);applyRef.current=onApply;phaseRef.current=phase;
 function dispose(){generation.current++;controller.current?.abort();controller.current=null;capture.current?.cancel();capture.current=null;if(utterance.current)cancelVoice(utterance.current);utterance.current=null;stopping.current=false;}
 function discard(message='Recording discarded. Typed text is retained.'){dispose();setApplying(false);setPhase('idle');setTranscript('');setSeconds(0);setError('');setNotice(message);}
 useEffect(()=>{onBusy(phase!=='idle');return()=>onBusy(false);},[phase,onBusy]);
 useEffect(()=>{
  if(!active){dispose();setPhase('idle');setTranscript('');return;}
  const c=new AbortController();void voiceAvailability(c.signal).then(setAvailability).catch(e=>{if(!c.signal.aborted){setAvailability(null);if(e instanceof AgentRequestError&&e.status===401)onExpired(e);}});return()=>c.abort();
 },[active]);
 useEffect(()=>{dispose();setPhase('idle');setTranscript('');setSeconds(0);return()=>dispose();},[contextVersion,active]);
 useEffect(()=>{if(disabled&&phaseRef.current!=='idle')discard('Voice input stopped because the CRM workflow changed. Typed text is retained.');},[disabled]);
 useEffect(()=>{const hide=()=>discard();const visibility=()=>{if(document.hidden)discard();};window.addEventListener('pagehide',hide);document.addEventListener('visibilitychange',visibility);return()=>{window.removeEventListener('pagehide',hide);document.removeEventListener('visibilitychange',visibility);dispose();};},[]);
 async function start(){
  if(!active||disabled||contextVersion===undefined||!availability?.available||phaseRef.current!=='idle')return;
  dispose();const token=generation.current,c=new AbortController();controller.current=c;setError('');setNotice('');setSeconds(0);setPhase('permission');phaseRef.current='permission';
  try{
   const recorder=await beginVoiceCapture(c.signal,setSeconds,()=>finishRef.current(),message=>{if(token===generation.current){dispose();setPhase('idle');setError(message);}});
   if(token!==generation.current||c.signal.aborted){recorder.cancel();return;}
   capture.current=recorder;setPhase('recording');phaseRef.current='recording';
  }catch(e){if(token!==generation.current||c.signal.aborted)return;dispose();setPhase('idle');const name=e instanceof DOMException?e.name:'';
   setError(name==='NotAllowedError'?'Microphone permission was denied. Allow it in browser settings or continue typing.':name==='NotFoundError'?'No microphone was found. Connect one or continue typing.':name==='NotReadableError'?'The microphone is unavailable or in use. Continue typing or try again.':e instanceof Error?e.message:'Recording could not start. Continue typing.');}
 }
 async function finish(){
  if(stopping.current||!capture.current||phaseRef.current!=='recording')return;
  stopping.current=true;const token=generation.current,c=controller.current!,recorder=capture.current,context=contextVersion!;setPhase('transcribing');phaseRef.current='transcribing';setNotice('Microphone stopped. Transcribing locally…');
  try{
   const audio=await recorder.stop();capture.current=null;if(token!==generation.current||c.signal.aborted)return;
   const id=crypto.randomUUID();utterance.current=id;const result=await transcribeVoice(audio,id,context,c.signal);
   if(token!==generation.current||c.signal.aborted)return;
   utterance.current=null;setTranscript(result.transcript);setPhase('review');setNotice('Review names, amounts, GB, negation and identifiers. Nothing has been sent to the assistant.');
  }catch(e){if(token!==generation.current||c.signal.aborted)return;dispose();setPhase('idle');setNotice('');if(e instanceof AgentRequestError&&e.status===401)onExpired(e);setError(e instanceof Error?e.message:'Transcription failed. Your typed text is retained.');}
  finally{if(token===generation.current)stopping.current=false;}
 }
 finishRef.current=()=>void finish();
 async function apply(mode:'append'|'replace'){
  if(disabled||!active||applying||!transcript.trim())return;
  const token=generation.current;setApplying(true);setError('');
  try{
   const scope=await getWorkspace();if(token!==generation.current)return;
   if(scope.contextVersion!==contextVersion){discard('Customer or account changed. Transcript discarded; record again in the current context.');onScopeVerified(scope);return;}
   if(applyRef.current(transcript.trim(),mode)){dispose();setTranscript('');setPhase('idle');setNotice('Transcript added. Review the request, then press Ask AI assistant.');}
   else setError('Combined request exceeds 4000 characters. Edit the transcript or typed request; nothing was replaced.');
  }catch(e){if(token!==generation.current)return;if(e instanceof AgentRequestError&&e.status===401)onExpired(e);setError('Could not verify the current context. Typed text and transcript are retained; try explicitly again.');}
  finally{setApplying(false);}
 }

 const supported=captureSupported();
 return <div className="voice-input" aria-label="Voice input">
  <div className="voice-heading"><strong>Voice input <span className="voice-badge">Experimental · English · local</span></strong></div>
  <p className="voice-help">Speak, review the text, then Ask. Voice never sends or confirms a CRM action.</p>
  {!supported&&<p className="voice-help">Microphone capture needs a supported browser on localhost or HTTPS. Keyboard input remains available.</p>}
  {supported&&!availability?.available&&<p className="voice-help">Voice is not enabled on this agent. Continue typing; local voice setup is required.</p>}
  {phase==='idle'&&<button type="button" className="p3-secondary voice-mic" onClick={()=>void start()} disabled={!active||disabled||!supported||!availability?.available}>Start voice input</button>}
  {phase==='permission'&&<><p role="status">Waiting for microphone permission…</p><button type="button" className="p3-secondary" onClick={()=>discard()}>Cancel voice input</button></>}
  {phase==='recording'&&<><p role="status" className="voice-recording"><span aria-hidden="true">●</span> Recording · {seconds}s / 30s</p><div className="voice-actions"><button type="button" className="p3-secondary" onClick={()=>void finish()}>Stop recording</button><button type="button" className="p3-secondary" onClick={()=>discard()}>Cancel voice input</button></div></>}
  {phase==='transcribing'&&<><p role="status">Transcribing locally… Microphone released.</p><button type="button" className="p3-secondary" onClick={()=>discard()}>Cancel transcription</button></>}
  {phase==='review'&&<div className="voice-review"><label htmlFor="voice-transcript">Review and edit transcript</label><textarea id="voice-transcript" rows={3} maxLength={4000} value={transcript} onChange={e=>setTranscript(e.target.value)} disabled={!active||disabled||applying}/><p>{transcript.length}/4000 characters · not sent</p><div className="voice-actions">
   <button type="button" className="p3-secondary" disabled={!transcript.trim()||disabled||!active||applying} onClick={()=>void apply('append')}>{hasTypedText?'Append transcript':'Use transcript'}</button>
   {hasTypedText&&<button type="button" className="p3-secondary" disabled={!transcript.trim()||disabled||!active||applying} onClick={()=>void apply('replace')}>Replace typed request</button>}
   <button type="button" className="p3-secondary" onClick={()=>discard('Transcript discarded. Typed text is retained.')}>Discard transcript</button></div></div>}
  {applying&&<p role="status">Verifying the current context before insertion…</p>}
  {notice&&<p role="status" className="voice-help">{notice}</p>}{error&&<p role="alert" className="voice-error">{error}</p>}
 </div>;
}

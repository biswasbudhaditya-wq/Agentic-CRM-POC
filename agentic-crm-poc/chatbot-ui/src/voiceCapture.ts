export type VoiceCapture = { stop: () => Promise<Blob>; cancel: () => void };
export function captureSupported(): boolean {
  return window.isSecureContext && !!navigator.mediaDevices?.getUserMedia && !!window.AudioContext && !!window.AudioWorkletNode;
}
export function encodeVoiceWav(chunks: Float32Array[], rate: number): Blob {
  if (!Number.isFinite(rate) || rate<16000 || rate>192000) throw new Error('Microphone sample rate is unsupported. Use typing.');
  const length=chunks.reduce((n,c)=>n+c.length,0);
  if(length/rate<.25)throw new Error('Recording is too short. Speak for at least a moment.');
  if(length/rate>30.01)throw new Error('Recording exceeds30seconds; record a shorter request.');
  const source=new Float32Array(length);let at=0;for(const chunk of chunks){source.set(chunk,at);at+=chunk.length;}
  const count=Math.min(480000,Math.floor(length*16000/rate));const data=new ArrayBuffer(44+count*2),view=new DataView(data);
  const label=(at:number,s:string)=>{for(let i=0;i<s.length;i++)view.setUint8(at+i,s.charCodeAt(i));};
  label(0,'RIFF');view.setUint32(4,36+count*2,true);label(8,'WAVE');label(12,'fmt ');view.setUint32(16,16,true);
  view.setUint16(20,1,true);view.setUint16(22,1,true);view.setUint32(24,16000,true);view.setUint32(28,32000,true);view.setUint16(32,2,true);view.setUint16(34,16,true);label(36,'data');view.setUint32(40,count*2,true);
  for(let i=0;i<count;i++){
    const start=Math.floor(i*rate/16000),end=Math.min(length,Math.max(start+1,Math.floor((i+1)*rate/16000)));let sum=0;
    for(let j=start;j<end;j++)sum+=Number.isFinite(source[j])?source[j]:0;
    const value=Math.max(-1,Math.min(1,sum/(end-start)));view.setInt16(44+i*2,Math.round(value*(value<0?32768:32767)),true);
  }
  return new Blob([data],{type:'audio/wav'});
}
export async function beginVoiceCapture(signal:AbortSignal,onSeconds:(s:number)=>void,onLimit:()=>void,onFailure:(m:string)=>void):Promise<VoiceCapture>{
  if(!captureSupported())throw new Error('This browser cannot record local dictation. Use Chrome on localhost/HTTPS, or type your request.');
  const stream=await navigator.mediaDevices.getUserMedia({audio:{channelCount:1,echoCancellation:true,noiseSuppression:true},video:false});
  if(signal.aborted){stream.getTracks().forEach(t=>t.stop());throw new DOMException('Cancelled','AbortError');}
  let context:AudioContext|undefined,node:AudioWorkletNode|undefined,source:MediaStreamAudioSourceNode|undefined;
  let timer:ReturnType<typeof setInterval>|undefined,limit:ReturnType<typeof setTimeout>|undefined,closed=false,stopped:(()=>void)|undefined;
  const chunks:Float32Array[]=[];let samples=0;
  const cleanup=()=>{
    if(closed)return;closed=true;clearInterval(timer);clearTimeout(limit);signal.removeEventListener('abort',cleanup);
    for(const track of stream.getTracks()){track.onended=null;track.stop();}source?.disconnect();node?.disconnect();if(node)node.port.onmessage=null;
    void context?.close().catch(()=>{});
  };
  signal.addEventListener('abort',cleanup,{once:true});
  try{
    context=new AudioContext();await context.audioWorklet.addModule(new URL('./voiceCapture.worklet.js',import.meta.url));
    if(signal.aborted||closed)throw new DOMException('Cancelled','AbortError');
    node=new AudioWorkletNode(context,'voice-pcm-capture',{numberOfInputs:1,numberOfOutputs:1,outputChannelCount:[1]});
    node.port.onmessage=({data})=>{
      if(closed)return;
      if(data.kind==='stopped'){stopped?.();return;}
      if(data.kind==='pcm'&&data.data instanceof ArrayBuffer){
        const chunk=new Float32Array(data.data);const remaining=Math.max(0,Math.floor(context!.sampleRate*30)-samples);
        if(remaining){const bounded=chunk.subarray(0,remaining);chunks.push(bounded);samples+=bounded.length;}
        if(samples>=context!.sampleRate*30)onLimit();
      }
    };
    source=context.createMediaStreamSource(stream);source.connect(node);node.connect(context.destination);await context.resume();
    if(signal.aborted||closed)throw new DOMException('Cancelled','AbortError');
    for(const track of stream.getTracks())track.onended=()=>{cleanup();onFailure('Microphone disconnected. Your typed request is retained.');};
    const began=Date.now();timer=setInterval(()=>{const seconds=(Date.now()-began)/1000;onSeconds(Math.min(30,Math.floor(seconds)));if(seconds>=30)onLimit();},250);limit=setTimeout(onLimit,30000);
    return {cancel:()=>{cleanup();chunks.length=0;},stop:async()=>{
      if(closed)throw new Error('Recording was cancelled.');
      // Flush buffered PCM before closing the worklet. Always release the mic.
      try{await Promise.race([new Promise<void>(resolve=>{stopped=resolve;node!.port.postMessage('stop');}),new Promise<void>(resolve=>setTimeout(resolve,200))]);return encodeVoiceWav(chunks,context!.sampleRate);}
      finally{cleanup();chunks.length=0;}
    }};
  }catch(error){cleanup();throw error;}
}

// Local PCM capture only. No recognition, network or CRM access.
class VoicePcmCapture extends AudioWorkletProcessor {
  constructor() {
    super(); this.buffer = new Float32Array(4096); this.offset = 0; this.recording = true;
    this.port.onmessage = ({data}) => {
      if (data === 'stop') { this.recording = false; this.flush(); this.port.postMessage({kind:'stopped'}); }
    };
  }
  flush() {
    if (!this.offset) return;
    const data = this.buffer.slice(0,this.offset); this.port.postMessage({kind:'pcm',data:data.buffer},[data.buffer]); this.offset=0;
  }
  process(inputs, outputs) {
    for (const output of outputs) for (const channel of output) channel.fill(0);
    if (this.recording && inputs[0]?.[0]) {
      for (const value of inputs[0][0]) { this.buffer[this.offset++] = value; if(this.offset===this.buffer.length)this.flush(); }
    }
    return true;
  }
}
registerProcessor('voice-pcm-capture',VoicePcmCapture);

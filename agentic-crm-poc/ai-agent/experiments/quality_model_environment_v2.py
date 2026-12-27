"""Owned local Ollama process using only an already-installed model. No pulls/install.
Never stop/unload/change the owner's Ollama instance. Only this process is cleaned.
"""
from contextlib import contextmanager
import json, os, signal, socket, subprocess, tempfile, time, urllib.request
from pathlib import Path

MODEL='gemma4:e4b'
DIGEST='c6eb396dbd5992bbe3f5cdb947e8bbc0ee413d7c17e2beaae69f5d569cf982eb'

def api(origin,path,body=None,timeout=5):
    req=urllib.request.Request(origin+'/api/'+path, data=None if body is None else json.dumps(body).encode(),
        headers={'Content-Type':'application/json'})
    with urllib.request.urlopen(req,timeout=timeout) as response:return json.load(response)

@contextmanager
def owned_ollama():
    with socket.socket() as sock:sock.bind(('127.0.0.1',0));port=sock.getsockname()[1]
    origin='http://127.0.0.1:'+str(port)
    assertion=subprocess.Popen(['/usr/bin/caffeinate','-i','-w',str(os.getpid())])
    with tempfile.TemporaryDirectory(prefix='crm-quality-ollama-') as directory:
        log=Path(directory)/'server.log'
        with log.open('w') as output:
            child=subprocess.Popen(['/opt/homebrew/bin/ollama','serve'],env={**os.environ,'OLLAMA_HOST':origin,
                'OLLAMA_MODELS':str(Path.home()/'.ollama/models'),'OLLAMA_MAX_LOADED_MODELS':'1'},stdout=output,stderr=subprocess.STDOUT,start_new_session=True)
            try:
                for _ in range(100):
                    if child.poll() is not None:raise RuntimeError('Owned Ollama exited during startup')
                    try:metadata=api(origin,'tags');break
                    except Exception:time.sleep(.1)
                else:raise RuntimeError('Owned Ollama startup limit')
                model=next((m for m in metadata['models'] if m['name']==MODEL),None)
                if not model or model['digest']!=DIGEST:raise RuntimeError('Approved installed model digest not found; no download attempted')
                assertion_text=subprocess.check_output(['/usr/bin/pmset','-g','assertions'],text=True)
                verified=any('caffeinate' in line and str(assertion.pid) in line and 'PreventUserIdleSystemSleep' in line for line in assertion_text.splitlines())
                if not verified:raise RuntimeError('Owned idle-sleep assertion not verified')
                yield origin,{'model':MODEL,'digest':DIGEST,'version':api(origin,'version')['version'],'ownedLoopbackPort':port,'ownedServerPid':child.pid,'idleSleepAssertionVerified':verified}
            finally:
                os.killpg(child.pid,signal.SIGTERM)
                try:child.wait(timeout=10)
                except subprocess.TimeoutExpired:os.killpg(child.pid,signal.SIGKILL);child.wait(timeout=5)
                assertion.terminate();assertion.wait(timeout=5)

"""Owned local Ollama process using only an already-installed model. No pulls/install.
Never stop/unload/change the owner's Ollama instance. Only this process is cleaned.
"""
from contextlib import contextmanager
import json, os, socket, subprocess, tempfile, time, urllib.request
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
    with tempfile.TemporaryDirectory(prefix='crm-quality-ollama-') as directory:
        log=Path(directory)/'server.log'
        with log.open('w') as output:
            child=subprocess.Popen(['/opt/homebrew/bin/ollama','serve'],env={**os.environ,'OLLAMA_HOST':origin,
                'OLLAMA_MODELS':str(Path.home()/'.ollama/models'),'OLLAMA_MAX_LOADED_MODELS':'1'},stdout=output,stderr=subprocess.STDOUT)
            try:
                for _ in range(100):
                    if child.poll() is not None:raise RuntimeError('Owned Ollama exited during startup')
                    try:metadata=api(origin,'tags');break
                    except Exception:time.sleep(.1)
                else:raise RuntimeError('Owned Ollama startup limit')
                model=next((m for m in metadata['models'] if m['name']==MODEL),None)
                if not model or model['digest']!=DIGEST:raise RuntimeError('Approved installed model digest not found; no download attempted')
                yield origin,{'model':MODEL,'digest':DIGEST,'version':api(origin,'version')['version'],'ownedLoopbackPort':port}
            finally:
                child.terminate()
                try:child.wait(timeout=10)
                except subprocess.TimeoutExpired:child.kill();child.wait(timeout=5)

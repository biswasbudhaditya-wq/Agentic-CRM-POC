"""Prepare pinned local speech tools/models in ignored workspace storage only.
Run explicitly. No automatic download at gateway startup, no system installation.
"""
import gzip,concurrent.futures,hashlib,json,os,pathlib,shutil,subprocess,tarfile,urllib.request,zipfile
ROOT=pathlib.Path(__file__).resolve().parents[1];STORE=ROOT/'.voice-runtime';STORE.mkdir(exist_ok=True)
def metadata(url):
 with urllib.request.urlopen(url,timeout=30) as r:return json.load(r)
def download(url,path,expected=None):
 if path.exists() and expected and hashlib.sha256(path.read_bytes()).hexdigest()==expected:return path
 if path.name=='whisper-source.tar.gz' and path.exists():
  try:
   with gzip.open(path,'rb') as test:
    while test.read(1024*1024):pass
   if tarfile.is_tarfile(path):return path
  except (EOFError,OSError):path.unlink()
 partial=path.with_suffix(path.suffix+'.part')
 if path.name=='whisper-source.tar.gz':
  subprocess.run(['curl','--silent','--show-error','--fail','--location','--retry','2','--max-time','600','--output',str(partial),url],check=True)
 else:
  with urllib.request.urlopen(url,timeout=60) as response,partial.open('wb') as out:shutil.copyfileobj(response,out)
 digest=hashlib.sha256(partial.read_bytes()).hexdigest()
 if expected and digest!=expected:partial.unlink();raise RuntimeError('Official artifact hash mismatch: '+path.name)
 partial.replace(path);print('Downloaded and hashed',path.name,flush=True);return path
pin=STORE/'dependencies.json'
if not pin.exists():shutil.copyfile(ROOT/'docs/voice/voice-dependencies.json',pin)
d=json.loads(pin.read_text());assert d['whisperVersion']=='v1.9.6' and d['cmakeVersion']=='4.2.3'
commit=d.get('sourceCommit') or metadata('https://api.github.com/repos/ggml-org/whisper.cpp/commits/'+d['whisperVersion'])['sha'];d['sourceCommit']=commit;d['sourceUrl']='https://codeload.github.com/ggml-org/whisper.cpp/tar.gz/'+commit
jobs=[(d['sourceUrl'],STORE/'whisper-source.tar.gz',d.get('sourceArchiveSha256')),(d['cmakeWheel']['url'],STORE/d['cmakeWheel']['filename'],d['cmakeWheel']['sha256'])]
for name,info in d['models'].items():jobs.append(('https://huggingface.co/ggerganov/whisper.cpp/resolve/'+d['modelRepositoryRevision']+'/'+name,STORE/name,info['sha256']))
with concurrent.futures.ThreadPoolExecutor(max_workers=3) as pool:
 for future in [pool.submit(download,*j) for j in jobs]:future.result()
d['sourceArchiveSha256']=hashlib.sha256((STORE/'whisper-source.tar.gz').read_bytes()).hexdigest()
tools=STORE/'build-tools';tools.mkdir(exist_ok=True)
with zipfile.ZipFile(STORE/d['cmakeWheel']['filename']) as wheel:wheel.extractall(tools)
cmake=tools/'cmake/data/bin/cmake';assert cmake.is_file()
for binary in (cmake.parent).iterdir():
 if binary.is_file():binary.chmod(0o755)
source=STORE/'source';source.mkdir(exist_ok=True)
with tarfile.open(STORE/'whisper-source.tar.gz') as archive:
 archive_root=archive.getmembers()[0].name.split('/')[0]
 archive.extractall(source,filter='data')
project=source/archive_root
assert project.is_relative_to(source) and (project/'CMakeLists.txt').exists()
assert 'MIT' in (project/'LICENSE').read_text();build=STORE/'build'
subprocess.run([str(cmake),'--fresh','-S',str(project),'-B',str(build),'-DCMAKE_BUILD_TYPE=Release','-DBUILD_SHARED_LIBS=OFF','-DWHISPER_BUILD_TESTS=OFF','-DWHISPER_BUILD_SERVER=OFF','-DGGML_METAL_EMBED_LIBRARY=ON','-DGGML_NATIVE=OFF'],check=True)
subprocess.run([str(cmake),'--build',str(build),'--target','whisper-cli','-j','3'],check=True)
binary=build/'bin/whisper-cli';d['binary']=str(binary.relative_to(ROOT));d['binarySha256']=hashlib.sha256(binary.read_bytes()).hexdigest();pin.write_text(json.dumps(d,indent=2)+'\n')
print(json.dumps({'status':'BUILT','sourceCommit':commit,'binarySha256':d['binarySha256'],'models':d['models'],'systemInstall':False},indent=2))

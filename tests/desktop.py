"""End-to-end checks for the Windows ZIP without showing a browser or progress window."""
import hashlib
import json
import os
from pathlib import Path
import re
import socket
import subprocess
import sys
from tempfile import TemporaryDirectory
import time
from urllib.request import Request, urlopen
from zipfile import ZipFile

ROOT = Path(__file__).resolve().parents[1]

def wait_for_game(process, data):
    log = data / 'launcher.log'
    start = time.monotonic()
    while time.monotonic() - start < 180:
        lines = log.read_text(encoding='utf-8-sig') if log.exists() else ''
        if process.poll() is not None:
            raise RuntimeError(lines)
        match = re.search(r'LEANQUEST_URL=(http://127\.0\.0\.1:\d+)', lines)
        if match:
            url = match[1]
            status = json.load(urlopen(url + '/api/status', timeout=5))
            if status['state'] == 'ready':
                assert status['version'] == '4.36.0' and status['desktop']
                print('Ready in %.1f seconds at %s' % (time.monotonic()-start, url), flush=True)
                return url
            if status['state'] == 'error':
                time.sleep(.5)
                raise RuntimeError(log.read_text(encoding='utf-8-sig'))
        time.sleep(.4)
    raise TimeoutError('Waiting for desktop service')

def request(url, level, proof):
    req = Request(url + '/api/check', data=json.dumps({'id':level,'proof':proof}).encode(),
                  headers={'Content-Type':'application/json', 'X-Lean-Quest':'1'})
    return json.load(urlopen(req,timeout=20))

def main():
    (ROOT/'.tmp').mkdir(exist_ok=True)
    with TemporaryDirectory(prefix='解压 测试',dir=ROOT/'.tmp') as work:
        with ZipFile(ROOT/'LeanQuest.zip') as z:
            z.extractall(work)
        release = Path(work)/'LeanQuest'
        data = Path(work)/'本地 数据'
        app = [str(release/'开始游戏.exe'), '--headless']
        # Hold the requested port, forcing the game to find another free one.
        conflict = socket.socket()
        conflict.bind(('127.0.0.1',0))
        port = conflict.getsockname()[1]
        env = {
            'SystemRoot': os.environ['SystemRoot'],
            'PATH': str(Path(os.environ['SystemRoot'])/'System32'),
            'TEMP': work,'TMP':work,'USERPROFILE':work,'LOCALAPPDATA':str(data),
            'LEANQUEST_DATA':str(data),'PORT':str(port),
            'LEAN_BIN':'missing','LEAN_PATH':'missing','NODE_OPTIONS':'--invalid',
        }
        game = subprocess.Popen(app,cwd=work,env=env)
        try:
            url=wait_for_game(game,data)
            assert str(port)!=url.split(':')[-1]
            course=json.load(urlopen(url+'/api/course'))
            count=0
            for chapter in course:
                for no,level in enumerate(chapter['levels'],1):
                    key=f"{chapter['id']}-{no}"
                    result=request(url,key,level['solution'])
                    assert result['status']=='passed', (key,result)
                    count+=1
            assert count==72
            assert request(url,'1-1','sorry')['status']=='error'
            assert len(request(url,'3-3','constructor')['goals'])==2
            print('All 72 exercises, rejection and subgoals passed', flush=True)

            binary = next(data.glob('runtime/*/node.exe'))
            assert hashlib.sha256(binary.read_bytes()).hexdigest()=='f691be7921d1e32d13307f3ed4ef16958d2ea36b69586c5a51043cbd220ca825'
            stamp = binary.stat().st_mtime_ns
            subprocess.run(app,check=True,cwd=work,env=env,timeout=25)
            assert binary.stat().st_mtime_ns==stamp
            assert (data/'launcher.log').read_text(encoding='utf-8-sig').count('LEANQUEST_URL='+url)==2
            print('Port conflict, repeated launch and cache passed',flush=True)
            subprocess.run([sys.executable,str(release/'tests/browser.py')],check=True,
                           env={**os.environ,'PORT':url.split(':')[-1]},timeout=120)
            assert game.wait(timeout=35)==0
            print('Automatic shutdown passed',flush=True)
        finally:
            conflict.close()
            if game.poll() is None:
                # Only stop the launcher's own process tree, never another local service.
                subprocess.run(['taskkill.exe','/pid',str(game.pid),'/t','/f'],check=False)
                game.wait()
            time.sleep(.8)

if __name__=='__main__':
    main()

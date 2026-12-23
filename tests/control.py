"""Exercise the actual Manager commands against empty, private directories."""
import json, os, shutil, subprocess, sys, tempfile, time, urllib.request
from pathlib import Path

def check(exe, profile):
    # Only the fixture profile can be used for this child. No connection to the real DB.
    binary=profile/'CodexUsageBin'
    guard=profile/'CodexUsageGuard'
    for p in (binary,guard,profile/'sessions',profile/'traces',profile/'state'):
        p.mkdir()
    for f in ('codex-guard.exe','codex-ingest.exe'):
        shutil.copyfile(Path(sys.argv[2]).resolve(strict=True)/f,binary/f)
    cfg=dict(state=str(profile/'state'),sessions=str(profile/'sessions'),traces=str(profile/'traces'),
             pg_bin=str(Path(shutil.which('pg_config')).parent),pg_port=64389,pg_database='test_dashboard',
             pg_user='test_dashboard',ingest=str(binary/'codex-ingest.exe'),trace_enabled=False)
    (guard/'guard-config.json').write_text(json.dumps(cfg),encoding='utf8')
    url='http://127.0.0.1:4178/api/'
    local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    # Refuse to send controls to a pre-existing server.
    import socket
    with socket.socket() as s:
        s.bind(('127.0.0.1',4178))
    def send(action):
        assert proc.poll() is None
        req=urllib.request.Request(url+action,data=b'',headers={'X-Codex-Dashboard':'1'})
        with local.open(req,timeout=10) as response:
            return json.load(response)
    with subprocess.Popen([str(exe),'--web'],env=dict(os.environ,LOCALAPPDATA=str(profile)),
                          creationflags=subprocess.CREATE_NO_WINDOW) as proc:
        try:
            for _ in range(40):
                try:
                    status=send('status')
                    break
                except OSError:
                    time.sleep(.25)
            else:
                raise RuntimeError('test service unavailable')
            assert status['error']=='local_login'
            assert status['manager']['paused'] is False
            assert send('pause')['paused'] is True
            assert (profile/'state/pause.json').is_file()
            assert send('status')['manager']['paused'] is True
            assert send('resume')['paused'] is False
            assert send('status')['manager']['paused'] is False
            print('PASS detached local profile, DB offline, API -> Manager pause/status/resume')
        finally:
            if proc.poll() is None:
                proc.terminate()
            proc.wait(timeout=10)

if __name__=='__main__':
    with tempfile.TemporaryDirectory(prefix='dashboard-controls-') as tmp:
        check(Path(sys.argv[1]).resolve(strict=True),Path(tmp).resolve())

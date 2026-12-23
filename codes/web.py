"""Start the optional loopback web view for the lifetime of this console."""
import os
from pathlib import Path
import socket
import subprocess
import time
import urllib.request
import webbrowser

def main():
    path = Path(os.environ['LOCALAPPDATA'])/'Codex Usage Dashboard'/'codex-usage-dashboard.exe'
    if not path.is_file():
        print('먼저 Codex Usage Dashboard를 설치하세요.')
        return 1
    with socket.socket() as probe:
        try:
            probe.bind(('127.0.0.1',4178))
        except OSError:
            print('이미 4178 포트를 사용 중입니다. 기존 웹 창을 확인하세요.')
            return 1
    url='http://127.0.0.1:4178/'
    local = urllib.request.build_opener(urllib.request.ProxyHandler({}))
    with subprocess.Popen([str(path),'--web'],creationflags=subprocess.CREATE_NO_WINDOW) as server:
        try:
            for _ in range(40):
                if server.poll() is not None:
                    return 1
                try:
                    with local.open(url,timeout=1) as r:
                        if r.status==200: break
                except OSError:
                    time.sleep(.2)
            else:
                print('웹 서버가 응답하지 않습니다.')
                return 1
            print('이 PC의 웹 화면을 열었습니다.',url)
            webbrowser.open(url)
            input('웹 서버를 종료하려면 Enter를 누르세요. DB 수집은 계속됩니다.')
        finally:
            if server.poll() is None:
                server.terminate()
            server.wait(timeout=8)
    return 0
if __name__=='__main__':
    raise SystemExit(main())

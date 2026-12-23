"""PostgreSQL test cluster with a random role, private password and no inherited DB settings."""
from contextlib import contextmanager
import os
from pathlib import Path
import secrets
import shutil
import socket
import subprocess
import tempfile


@contextmanager
def temporary_postgres():
    pg_config = shutil.which('pg_config')
    if not pg_config:
        raise SystemExit('PostgreSQL bin 폴더를 PATH에 추가하세요.')
    bindir = Path(pg_config).parent
    with tempfile.TemporaryDirectory(prefix='dashboard-bench-') as folder:
        root = Path(folder).resolve()
        with socket.socket() as sock:
            sock.bind(('127.0.0.1', 0))
            port = sock.getsockname()[1]
        if port in (5432, 5433):
            raise RuntimeError('reserved port')
        env = {k:v for k,v in os.environ.items() if not k.upper().startswith('PG')}
        env.update(PGHOST='127.0.0.1', PGPORT=str(port), PGDATABASE='postgres',
                   PGUSER='fixture_'+secrets.token_hex(8), PGPASSWORD=secrets.token_hex(24),
                   PGCONNECT_TIMEOUT='4', PGCLIENTENCODING='UTF8', PGPASSFILE=str(root/'none'))

        def run(program, *args, sql=None):
            exe = bindir / (program + ('.exe' if os.name == 'nt' else ''))
            # On Windows the server can inherit pg_ctl's pipes beyond startup.
            if program == 'pg_ctl':
                subprocess.run([exe, *args], env=env, cwd=root, stdin=subprocess.DEVNULL,
                    stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, check=True,
                    timeout=90, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
                return
            result = subprocess.run([exe, *args], env=env, cwd=root, text=True,
                encoding='utf8', errors='replace', input=sql, capture_output=True,
                timeout=90, creationflags=getattr(subprocess, 'CREATE_NO_WINDOW', 0))
            if result.returncode:
                detail = result.stderr.strip()[:300].replace(env['PGPASSWORD'], '***')
                raise RuntimeError(f'{program} failed (exit {result.returncode}) {detail}')
            return result.stdout.strip()

        def db(query):
            return run('psql', '-XwqAt', '-v', 'ON_ERROR_STOP=1', sql=query)

        password = root/'pw'
        password.write_text(env['PGPASSWORD']+'\n', encoding='ascii')
        run('initdb', '-D', 'db', '-U', env['PGUSER'], '-A', 'scram-sha-256',
            '--pwfile=pw', '--no-locale', '-E', 'UTF8', '--no-sync')
        password.unlink()
        pid = root/'db'/'postmaster.pid'
        try:
            options = f'-h 127.0.0.1 -p {port} -c log_min_error_statement=panic'
            if os.name != 'nt':
                options += " -c unix_socket_directories=''"
            run('pg_ctl','start','-D','db','-l','postgres.log','-w','-t','40','-o',options)
            if (Path(db('SHOW data_directory;')).resolve() != root/'db'
                    or db('SELECT current_user;') != env['PGUSER']
                    or int(pid.read_text(encoding='utf8').splitlines()[3]) != port):
                raise RuntimeError('unexpected test cluster')
            yield db
        finally:
            if pid.exists():
                run('pg_ctl','stop','-D','db','-m','fast','-w','-t','60')

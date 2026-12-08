# Logical hash of an SQLite file (with its -wal if present), read from a copy.
# For cookies.sqlite, also list (host, name, session?) of every row: no values.
import sys, sqlite3, shutil, tempfile, os, hashlib, json
src = sys.argv[1]
d = tempfile.mkdtemp()
try:
    dst = os.path.join(d, 'db.sqlite')
    shutil.copy(src, dst)
    if os.path.exists(src + '-wal'): shutil.copy(src + '-wal', dst + '-wal')
    c = sqlite3.connect(dst)
    h = hashlib.sha256()
    for line in c.iterdump(): h.update(line.encode('utf8', 'replace'))
    out = {'hash': h.hexdigest()}
    if base.startswith('cookies.sqlite'):
        out['cookies'] = sorted(f"{r[0]} {r[1]} {'session' if r[2]==0 or r[3] else 'persistent'}" for r in c.execute("select host, name, expiry, isSession from moz_cookies") ) if 'isSession' in [x[1] for x in c.execute("pragma table_info(moz_cookies)")] else sorted(f"{r[0]} {r[1]} exp={'y' if r[2] else 'n'}" for r in c.execute("select host, name, expiry from moz_cookies"))
    base = os.path.basename(src)
    if base.startswith('cookies.sqlite') or base == 'Cookies':
        t, hk = ('moz_cookies', 'host') if base.startswith('cookies') else ('cookies', 'host_key')
        cols = [x[1] for x in c.execute(f"pragma table_info({t})")]
        rows = {}
        for r in c.execute(f"select * from {t}"):
            d = dict(zip(cols, r))
            rows[f"{d[hk]} {d['name']}"] = {k: hashlib.sha256(str(v).encode()).hexdigest()[:8] for k, v in d.items()}
        out['cookieCols'] = rows
    print(json.dumps(out))
finally:
    shutil.rmtree(d, ignore_errors=True)

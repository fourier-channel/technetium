# Logical hash of an SQLite file (with its -wal if present), read from a copy.
# For a cookie store, and for Firefox's quota store (storage.sqlite), also every
# row keyed by its identity, each column as a short hash: names which columns
# moved, never a value.
import sys, sqlite3, shutil, tempfile, os, hashlib, json
src = sys.argv[1]
tmp = tempfile.mkdtemp()
short = lambda v: hashlib.sha256(str(v).encode()).hexdigest()[:8]
try:
    dst = os.path.join(tmp, 'db.sqlite')
    shutil.copy(src, dst)
    if os.path.exists(src + '-wal'): shutil.copy(src + '-wal', dst + '-wal')
    c = sqlite3.connect(dst)
    h = hashlib.sha256()
    for line in c.iterdump(): h.update(line.encode('utf8', 'replace'))
    out = {'hash': h.hexdigest()}
    base = os.path.basename(src)
    if base.startswith('cookies.sqlite') or base == 'Cookies':
        t, hk = ('moz_cookies', 'host') if base.startswith('cookies') else ('cookies', 'host_key')
        cols = [x[1] for x in c.execute(f"pragma table_info({t})")]
        rows = {}
        for r in c.execute(f"select * from {t}"):
            row = dict(zip(cols, r))
            rows[f"{row[hk]} {row['name']}"] = {k: short(v) for k, v in row.items()}
        out['cookieCols'] = rows
    elif base == 'storage.sqlite':
        tables = {}
        for (t,) in c.execute("select name from sqlite_master where type='table'"):
            cols = [x[1] for x in c.execute(f"pragma table_info({t})")]
            key = 'origin' if 'origin' in cols else None
            rows = {}
            for i, r in enumerate(c.execute(f"select * from {t}")):
                row = dict(zip(cols, r))
                rows[str(row[key]) if key else str(i)] = {k: short(v) for k, v in row.items()}
            tables[t] = rows
        out['tables'] = tables
    print(json.dumps(out))
finally:
    shutil.rmtree(tmp, ignore_errors=True)

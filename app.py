import json
import os
import sqlite3
import threading
import time
import urllib.request
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path

import quality

DB = os.getenv('QEX_DB', 'data/market.db')
BASE = 'https://api.uexcorp.uk/2.0/'
RETENTION = 90 * 86400
SYNC_INTERVAL = 3600          # UEX refreshes commodities_prices_all hourly
RETRY_MIN, RETRY_MAX = 300, 3600

COLUMNS = ('bucket', 'kind', 'commodity', 'terminal', 'commodity_id', 'terminal_id',
           'buy', 'buy_avg', 'sell', 'sell_avg', 'scu_buy', 'scu_sell_stock', 'scu_sell',
           'status_buy', 'status_sell', 'container_sizes', 'modified')


def connect():
    Path(DB).parent.mkdir(parents=True, exist_ok=True)
    c = sqlite3.connect(DB, timeout=30)
    c.execute('PRAGMA journal_mode=WAL')
    return c


def init():
    with connect() as c:
        # v1 prototype table had no averages or status; it was never deployed, so replace it.
        old = [r[1] for r in c.execute('PRAGMA table_info(snapshots)')]
        if old and 'kind' not in old:
            c.execute('DROP TABLE snapshots')
        c.execute('''CREATE TABLE IF NOT EXISTS snapshots (
            bucket INTEGER, kind TEXT NOT NULL DEFAULT 'trade', commodity TEXT, terminal TEXT, commodity_id INTEGER, terminal_id INTEGER,
            buy REAL, buy_avg REAL, sell REAL, sell_avg REAL,
            scu_buy REAL, scu_sell_stock REAL, scu_sell REAL,
            status_buy INTEGER, status_sell INTEGER, container_sizes TEXT, modified INTEGER,
            PRIMARY KEY (bucket, kind, commodity, terminal))''')
        c.execute('''CREATE TABLE IF NOT EXISTS commodities (
            name TEXT PRIMARY KEY, id INTEGER, id_parent INTEGER, is_raw INTEGER, is_refined INTEGER,
            is_mineral INTEGER, is_extractable INTEGER, is_illegal INTEGER)''')
        c.execute('''CREATE TABLE IF NOT EXISTS terminals (
            id INTEGER PRIMARY KEY, name TEXT, star_system TEXT, planet TEXT, orbit TEXT, is_refinery INTEGER)''')
        c.execute('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT)')


def num(v):
    """Parse a non-negative number; None for missing or invalid values."""
    if v is None or v == '':
        return None
    try:
        f = float(v)
    except (TypeError, ValueError):
        return None
    return f if f >= 0 else None


def normalize(x, bucket, kind='trade'):
    """Turn one UEX record into a row tuple, or None if it is unusable."""
    if not isinstance(x, dict) or not x.get('commodity_name') or not x.get('terminal_name'):
        return None
    for key in ('price_buy', 'price_sell'):
        if x.get(key) not in (None, '', 0) and num(x.get(key)) is None:
            return None  # negative or garbage price: drop the whole record
    buy, sell = num(x.get('price_buy')) or 0.0, num(x.get('price_sell')) or 0.0
    if buy == 0 and sell == 0:
        return None
    modified = int(num(x.get('date_modified')) or num(x.get('date_added')) or 0)
    return (bucket, kind, x['commodity_name'], x['terminal_name'], x.get('id_commodity'), x.get('id_terminal'),
            buy, num(x.get('price_buy_avg')), sell, num(x.get('price_sell_avg')),
            num(x.get('scu_buy')), num(x.get('scu_sell_stock')), num(x.get('scu_sell')),
            x.get('status_buy'), x.get('status_sell'), x.get('container_sizes'), modified)


def set_state(c, **values):
    c.executemany('INSERT OR REPLACE INTO state VALUES (?,?)', [(k, str(v)) for k, v in values.items()])


def get_state(c):
    return {k: v for k, v in c.execute('SELECT key, value FROM state')}


def fetch(resource):
    headers = {'User-Agent': 'QuantumExchange/0.2'}
    if os.getenv('UEX_TOKEN'):
        headers['Authorization'] = 'Bearer ' + os.environ['UEX_TOKEN']
    with urllib.request.urlopen(urllib.request.Request(BASE + resource, headers=headers), timeout=45) as r:
        return json.load(r)


def fetch_rows(resource, bucket, kind):
    payload = fetch(resource)
    if payload.get('status') != 'ok' or not isinstance(payload.get('data'), list) or not payload['data']:
        raise ValueError('Invalid UEX %s response: status=%r' % (resource, payload.get('status')))
    rows = [normalize(x, bucket, kind) for x in payload['data']]
    good = [r for r in rows if r]
    return good, len(rows) - len(good)


FLAGS = ('is_raw', 'is_refined', 'is_mineral', 'is_extractable', 'is_illegal')


def collect_commodities(c, now):
    """Commodity flags (raw ore, refined, illegal...) change only with patches: refresh daily."""
    st = get_state(c)
    if st.get('commodities_at') and now - int(st['commodities_at']) < 86400:
        return
    payload = fetch('commodities')
    if payload.get('status') != 'ok' or not isinstance(payload.get('data'), list):
        raise ValueError('Invalid UEX commodities response')
    rows = [(x['name'], x.get('id'), x.get('id_parent'), *[int(bool(x.get(f))) for f in FLAGS])
            for x in payload['data'] if isinstance(x, dict) and x.get('name')]
    c.execute('DELETE FROM commodities')
    c.executemany('INSERT OR REPLACE INTO commodities VALUES (?,?,?,?,?,?,?,?)', rows)
    set_state(c, commodities_at=now)


def collect_terminals(c, now):
    """Where each terminal is (system, planet, orbit) and whether it's a refinery: refresh daily."""
    st = get_state(c)
    if st.get('terminals_at') and now - int(st['terminals_at']) < 86400:
        return
    payload = fetch('terminals')
    if payload.get('status') != 'ok' or not isinstance(payload.get('data'), list):
        raise ValueError('Invalid UEX terminals response')
    rows = [(x['id'], x.get('name'), x.get('star_system_name'), x.get('planet_name'), x.get('orbit_name'),
             int(bool(x.get('is_refinery')))) for x in payload['data'] if isinstance(x, dict) and x.get('id')]
    c.execute('DELETE FROM terminals')
    c.executemany('INSERT OR REPLACE INTO terminals VALUES (?,?,?,?,?,?)', rows)
    set_state(c, terminals_at=now)


def collect():
    now = int(time.time())
    bucket = now // 3600 * 3600
    try:
        good, rejected = fetch_rows('commodities_prices_all', bucket, 'trade')
        if not good:
            raise ValueError('UEX response had no usable rows')
        # Ore prices and commodity flags are extras: a failure there must not block trade prices.
        notes = []
        try:
            raw, raw_rejected = fetch_rows('commodities_raw_prices_all', bucket, 'raw')
            good += raw
            rejected += raw_rejected
        except Exception as e:
            notes.append('ore prices: %s' % e)
        with connect() as c:
            try:
                collect_commodities(c, now)
            except Exception as e:
                notes.append('commodity list: %s' % e)
            try:
                collect_terminals(c, now)
            except Exception as e:
                notes.append('terminal list: %s' % e)
            c.execute('DELETE FROM snapshots WHERE bucket=?', (bucket,))
            c.executemany('INSERT OR REPLACE INTO snapshots (%s) VALUES (%s)'
                          % (','.join(COLUMNS), ','.join('?' * len(COLUMNS))), good)
            c.execute('DELETE FROM snapshots WHERE bucket<?', (now - RETENTION,))
            set_state(c, updated=now, rows=len(good), rejected=rejected, last_error='; '.join(notes))
        return len(good), rejected
    except Exception as e:
        with connect() as c:
            set_state(c, last_error='%s: %s' % (time.strftime('%Y-%m-%d %H:%M UTC', time.gmtime(now)), e))
        raise


def worker():
    delay = RETRY_MIN
    while True:
        try:
            good, rejected = collect()
            print('Market synchronized: %d rows, %d rejected' % (good, rejected), flush=True)
            delay = RETRY_MIN
            time.sleep(SYNC_INTERVAL)
        except Exception as e:
            print('Market sync failed, retrying in %ds: %s' % (delay, e), flush=True)
            time.sleep(delay)
            delay = min(delay * 2, RETRY_MAX)


def market(c, now):
    c.row_factory = sqlite3.Row
    rows = [quality.annotate(dict(r), now) for r in c.execute(
        'SELECT s.*, t.star_system AS system, t.planet, t.orbit, t.is_refinery FROM snapshots s '
        'LEFT JOIN terminals t ON t.id=s.terminal_id WHERE s.bucket=(SELECT MAX(bucket) FROM snapshots)')]
    st = get_state(c)
    updated = int(st['updated']) if st.get('updated') else None
    counts = {k: sum(1 for r in rows if r['confidence'] == k) for k in quality.LEVELS}
    flags = {r['name']: {'id': r['id'], 'id_parent': r['id_parent'], **{f: r[f] for f in FLAGS}}
             for r in c.execute('SELECT * FROM commodities')}
    return {'rows': rows, 'commodities': flags, 'movers': movers(c), 'updated': updated, 'sync': quality.sync_health(updated, now),
            'last_error': st.get('last_error') or None, 'rejected': int(st.get('rejected') or 0),
            'confidence': counts}


def movers(c, hours=24):
    """Median per-terminal price change over ~hours, per commodity.

    Comparing each terminal with itself avoids fake moves when terminals
    start or stop reporting, which would shift a plain average.
    """
    latest = c.execute('SELECT MAX(bucket) FROM snapshots').fetchone()[0]
    if latest is None:
        return []
    prev = c.execute('SELECT MAX(bucket) FROM snapshots WHERE bucket<=?', (latest - hours * 3600,)).fetchone()[0]
    if prev is None:
        return []
    pairs = c.execute(
        'SELECT a.kind, a.commodity, a.buy, a.sell, b.buy, b.sell FROM snapshots a JOIN snapshots b '
        'ON a.kind=b.kind AND a.commodity=b.commodity AND a.terminal=b.terminal '
        'WHERE a.bucket=? AND b.bucket=? AND a.modified>=a.bucket-? AND b.modified>=b.bucket-?',
        (latest, prev, quality.FRESH_MAX_AGE, quality.FRESH_MAX_AGE))
    changes = {}
    for kind, name, buy, sell, old_buy, old_sell in pairs:
        side, new, old = ('sell', sell, old_sell) if sell and old_sell else ('buy', buy, old_buy)
        if new and old:
            changes.setdefault((kind, name, side), []).append((new - old) / old * 100)
    out = []
    for (kind, name, side), pcts in changes.items():
        pcts.sort()
        mid = len(pcts) // 2
        median = pcts[mid] if len(pcts) % 2 else (pcts[mid - 1] + pcts[mid]) / 2
        out.append({'commodity': name, 'kind': kind, 'side': side, 'pct': round(median, 2), 'terminals': len(pcts)})
    out.sort(key=lambda m: -abs(m['pct']))
    return out


def history(c, now):
    c.row_factory = sqlite3.Row
    # Only average reports that were fresh when collected, so old reports don't flatten the trend.
    return [dict(r) for r in c.execute(
        'SELECT bucket, kind, commodity, AVG(NULLIF(buy,0)) AS buy, AVG(NULLIF(sell,0)) AS sell, COUNT(*) AS reports '
        'FROM snapshots WHERE bucket>=? AND modified>=bucket-? GROUP BY bucket, kind, commodity ORDER BY bucket',
        (now - 7 * 86400, quality.FRESH_MAX_AGE))]


class Handler(SimpleHTTPRequestHandler):
    def __init__(self, *args, **kwargs):
        super().__init__(*args, directory=str(Path(__file__).parent / 'static'), **kwargs)

    def do_GET(self):
        if self.path not in ('/api/market', '/api/history', '/health'):
            return super().do_GET()
        now = int(time.time())
        with connect() as c:
            if self.path == '/api/market':
                data = market(c, now)
            elif self.path == '/api/history':
                data = history(c, now)
            else:
                st = get_state(c)
                updated = int(st['updated']) if st.get('updated') else None
                data = {'status': 'ok', 'sync': quality.sync_health(updated, now), 'updated': updated}
        raw = json.dumps(data).encode()
        self.send_response(200)
        self.send_header('Content-Type', 'application/json')
        self.send_header('Cache-Control', 'no-store')
        self.end_headers()
        self.wfile.write(raw)


if __name__ == '__main__':
    init()
    threading.Thread(target=worker, daemon=True).start()
    ThreadingHTTPServer(('0.0.0.0', int(os.getenv('PORT', '8080'))), Handler).serve_forever()

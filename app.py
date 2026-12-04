import os, sqlite3, json, time, urllib.request, threading
from http.server import ThreadingHTTPServer, SimpleHTTPRequestHandler
from pathlib import Path
DB=os.getenv('QEX_DB','data/market.db')
BASE='https://api.uexcorp.uk/2.0/'
def connect():
    Path(DB).parent.mkdir(parents=True,exist_ok=True)
    c=sqlite3.connect(DB,timeout=30); c.execute('PRAGMA journal_mode=WAL'); return c

def init():
    with connect() as c:
        c.execute('CREATE TABLE IF NOT EXISTS snapshots (bucket INTEGER, commodity TEXT, terminal TEXT, buy REAL, sell REAL, supply REAL, demand REAL, modified INTEGER, PRIMARY KEY(bucket,commodity,terminal))')
        c.execute('CREATE TABLE IF NOT EXISTS state (key TEXT PRIMARY KEY, value TEXT)')
def collect():
    headers={'User-Agent':'QuantumExchange/0.1'}
    if os.getenv('UEX_TOKEN'): headers['Authorization']='Bearer '+os.environ['UEX_TOKEN']
    with urllib.request.urlopen(urllib.request.Request(BASE+'commodities_prices_all',headers=headers),timeout=45) as r: payload=json.load(r)
    if payload.get('status')!='ok' or not isinstance(payload.get('data'),list) or not payload['data']: raise ValueError('Invalid UEX response')
    now=int(time.time()); bucket=now//3600*3600
    rows=[]
    for x in payload['data']:
        if not x.get('commodity_name') or not x.get('terminal_name'): continue
        rows.append((bucket,x['commodity_name'],x['terminal_name'],float(x.get('price_buy') or 0),float(x.get('price_sell') or 0),x.get('scu_buy'),x.get('scu_sell_stock'),int(x.get('date_modified') or x.get('date_added') or 0)))
    if not rows: raise ValueError('Empty normalized data')
    with connect() as c:
        c.execute('DELETE FROM snapshots WHERE bucket=?',(bucket,)); c.executemany('INSERT OR REPLACE INTO snapshots VALUES (?,?,?,?,?,?,?,?)',rows)
        c.execute('DELETE FROM snapshots WHERE bucket<?',(now-90*86400,)); c.execute('INSERT OR REPLACE INTO state VALUES (?,?)',('updated',str(now)))

def worker():
    while True:
        try: collect(); print('Market synchronized',flush=True)
        except Exception as e: print('Market sync failed:',e,flush=True)
        time.sleep(3600)

class Handler(SimpleHTTPRequestHandler):
    def __init__(self,*args,**kwargs): super().__init__(*args,directory=str(Path(__file__).parent/'static'),**kwargs)
    def do_GET(self):
        if self.path not in ('/api/market','/api/history','/health'): return super().do_GET()
        with connect() as c:
            c.row_factory=sqlite3.Row
            if self.path=='/api/market':
                rows=[dict(r) for r in c.execute('SELECT * FROM snapshots WHERE bucket=(SELECT MAX(bucket) FROM snapshots)')]; u=c.execute("SELECT value FROM state WHERE key='updated'").fetchone(); data={'rows':rows,'updated':int(u[0]) if u else None}
            elif self.path=='/api/history': data=[dict(r) for r in c.execute('SELECT bucket,commodity,AVG(NULLIF(buy,0)) AS buy,AVG(NULLIF(sell,0)) AS sell FROM snapshots WHERE bucket>=? GROUP BY bucket,commodity ORDER BY bucket',(int(time.time())-7*86400,))]
            else: data={'status':'ok'}
        raw=json.dumps(data).encode(); self.send_response(200); self.send_header('Content-Type','application/json'); self.send_header('Cache-Control','no-store'); self.end_headers(); self.wfile.write(raw)
if __name__=='__main__':
    init(); threading.Thread(target=worker,daemon=True).start(); ThreadingHTTPServer(('0.0.0.0',int(os.getenv('PORT','8080'))),Handler).serve_forever()

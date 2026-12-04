import unittest,tempfile,os,app,json
from unittest.mock import patch,MagicMock
class Tests(unittest.TestCase):
 def test_collect(self):
  with tempfile.TemporaryDirectory() as d:
   with patch.object(app,'DB',os.path.join(d,'test.db')):
    app.init(); response=MagicMock();response.__enter__.return_value=response;response.read.return_value=json.dumps({'status':'ok','data':[{'commodity_name':'Gold','terminal_name':'A','price_buy':10}]}).encode()
    with patch('urllib.request.urlopen',return_value=response): app.collect()
    with app.connect() as c: self.assertEqual(c.execute('SELECT buy FROM snapshots').fetchone()[0],10)

import json
import os
import tempfile
import time
import unittest
from unittest.mock import MagicMock, patch

import app
import quality

NOW = 1_800_000_000


def uex(rows, status='ok'):
    response = MagicMock()
    response.__enter__.return_value = response
    response.read.return_value = json.dumps({'status': status, 'data': rows}).encode()
    return response


# Shaped like the documented commodities_prices_all output.
GOLD_A = {'id_commodity': 1, 'id_terminal': 10, 'commodity_name': 'Gold', 'terminal_name': 'A',
          'price_buy': 10, 'price_buy_avg': 10.5, 'price_sell': 0, 'price_sell_avg': 0,
          'scu_buy': 500, 'scu_sell_stock': 0, 'scu_sell': 0, 'status_buy': 4, 'status_sell': None,
          'container_sizes': '1,2,4,8,16,32', 'date_added': NOW - 86400 * 30, 'date_modified': NOW - 600}


class Collector(unittest.TestCase):
    def setUp(self):
        self.dir = tempfile.TemporaryDirectory()
        self.db = patch.object(app, 'DB', os.path.join(self.dir.name, 'test.db'))
        self.db.start()
        app.init()

    def tearDown(self):
        self.db.stop()
        self.dir.cleanup()

    def test_collect_stores_documented_fields(self):
        with patch('urllib.request.urlopen', return_value=uex([GOLD_A])):
            self.assertEqual(app.collect(), (1, 0))
        with app.connect() as c:
            row = c.execute('SELECT buy, buy_avg, scu_buy, container_sizes, modified FROM snapshots').fetchone()
        self.assertEqual(row, (10, 10.5, 500, '1,2,4,8,16,32', NOW - 600))

    def test_bad_rows_are_rejected_and_counted(self):
        bad = [dict(GOLD_A, terminal_name='B', price_buy=-5),
               dict(GOLD_A, terminal_name='C', price_buy='abc'),
               dict(GOLD_A, terminal_name='D', price_buy=0, price_sell=0),
               {'commodity_name': 'Gold'}]
        with patch('urllib.request.urlopen', return_value=uex([GOLD_A] + bad)):
            self.assertEqual(app.collect(), (1, 4))

    def test_failed_sync_is_recorded_and_keeps_old_data(self):
        with patch('urllib.request.urlopen', return_value=uex([GOLD_A])):
            app.collect()
        with patch('urllib.request.urlopen', return_value=uex([], status='requests_limit_reached')):
            with self.assertRaises(ValueError):
                app.collect()
        with app.connect() as c:
            data = app.market(c, int(time.time()))
        self.assertEqual(len(data['rows']), 1)
        self.assertIn('requests_limit_reached', data['last_error'])

    def test_market_annotates_rows(self):
        stale = dict(GOLD_A, terminal_name='Old', date_modified=NOW - 10 * 86400)
        with patch('urllib.request.urlopen', return_value=uex([GOLD_A, stale])), \
                patch('time.time', return_value=NOW):
            app.collect()
            with app.connect() as c:
                data = app.market(c, NOW)
        by = {r['terminal']: r for r in data['rows']}
        self.assertEqual(by['A']['confidence'], 'high')
        self.assertEqual(by['Old']['freshness'], 'stale')
        self.assertEqual(data['confidence'], {'low': 1, 'medium': 0, 'high': 1})
        self.assertEqual(data['sync'], 'ok')


class Quality(unittest.TestCase):
    def test_freshness(self):
        self.assertEqual(quality.freshness(NOW - 3600, NOW), 'fresh')
        self.assertEqual(quality.freshness(NOW - 48 * 3600, NOW), 'aging')
        self.assertEqual(quality.freshness(NOW - 100 * 3600, NOW), 'stale')
        self.assertEqual(quality.freshness(0, NOW), 'unknown')

    def test_outlier_uses_25_percent_tolerance(self):
        self.assertFalse(quality.is_outlier(12, 10))
        self.assertTrue(quality.is_outlier(13, 10))
        self.assertFalse(quality.is_outlier(13, None))

    def test_confidence(self):
        self.assertEqual(quality.confidence('fresh', False), 'high')
        self.assertEqual(quality.confidence('fresh', True), 'medium')
        self.assertEqual(quality.confidence('aging', False), 'medium')
        self.assertEqual(quality.confidence('aging', True), 'low')
        self.assertEqual(quality.confidence('stale', False), 'low')

    def test_sync_health(self):
        self.assertEqual(quality.sync_health(None, NOW), 'never')
        self.assertEqual(quality.sync_health(NOW - 3600, NOW), 'ok')
        self.assertEqual(quality.sync_health(NOW - 3 * 3600, NOW), 'stale')


if __name__ == '__main__':
    unittest.main()

import csv
import json
import tempfile
import unittest
from pathlib import Path

from report import HERE, DEADLINES, build, collect, status

EVENTS = json.loads((HERE / 'example.json').read_text(encoding='utf-8'))
AT = '10:05:00'


class TestAccess(unittest.TestCase):
    def test_repeated_callback_does_not_reset_clock(self):
        orders = collect(EVENTS, AT)
        self.assertEqual(len(orders), 10)
        self.assertEqual(sum(o['repeats'] for o in orders), 2)
        self.assertEqual([o['seconds'] for o in orders if o['repeats']], [12, 53])

    def test_expected_decisions(self):
        orders = collect(EVENTS, AT)
        results = {o['ref']: o['states'][30] for o in orders}
        self.assertEqual({k:v for k,v in results.items() if v != 'ok'},
                         {'A102':'late', 'A108':'missing', 'A110':'wait'})

    def test_boundary(self):
        for limit in DEADLINES:
            self.assertEqual(status(True, limit, limit), 'ok')
            self.assertEqual(status(True, limit + 1, limit), 'late')
            self.assertEqual(status(False, limit, limit), 'wait')
            self.assertEqual(status(False, limit + 1, limit), 'missing')

    def test_delivery_order_does_not_matter(self):
        self.assertEqual(collect(EVENTS, AT), collect(reversed(EVENTS), AT))

    def test_mark_arrived_after_cutoff(self):
        self.assertEqual(collect(EVENTS, '10:00:30')[1]['seconds'], 0)
        at_31 = collect(EVENTS, '10:01:01')[1]
        self.assertEqual((at_31['granted'], at_31['states'][30]), ('', 'missing'))
        self.assertEqual(collect(EVENTS, '10:01:07')[1]['states'][30], 'late')

    def test_bad_events_fail_loudly(self):
        ok = ['A900','paid','10:00:11']
        grant = ['A900','grant','10:01:00']
        for batch in ([grant], [ok,grant,grant], [ok,['A900','grant','10:00:10']],
                      [['bad','paid',AT]], [['A900','void',AT]], [['A900','paid','25:00:00']]):
            with self.subTest(batch=batch), self.assertRaises(ValueError):
                collect(batch, AT)

    def test_no_payments(self):
        with tempfile.TemporaryDirectory() as dest, self.assertRaises(ValueError):
            build(EVENTS, '09:59:59', 30, Path(dest))

    def test_table_matches_csv_and_template(self):
        with tempfile.TemporaryDirectory() as temp:
            dest = Path(temp)
            for limit in DEADLINES:
                build(EVENTS, AT, limit, dest)
                with (dest / 'orders.csv').open(encoding='utf-8', newline='') as f:
                    header, *rows = csv.reader(f)
                expr = (dest / 'prepare.js').read_text(encoding='utf-8')
                table = json.loads(expr.split('=',1)[1].strip().rstrip(';'))
                self.assertEqual(header, [c['id'] for c in table['head']])
                self.assertEqual(rows, [[str(c['value']) for c in r['cells']] for r in table['rows']])
                self.assertNotIn('/*REPORT*/', (dest/'index.html').read_text(encoding='utf-8'))


if __name__ == '__main__':
    unittest.main()

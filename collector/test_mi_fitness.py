import unittest
from datetime import timezone
from types import SimpleNamespace
from unittest.mock import Mock

from mi_fitness import events, read_window


class TestMeasurements(unittest.TestCase):
    def test_uses_source_timestamp_and_valid_individual_samples(self):
        values = [
            (14, 98),
            (13, 97),
            (11, 96),
            (21, 98),
            (14, 0),
            (14, 101),
            (14, True),
            (None, 99),
        ]
        rows = [SimpleNamespace(epoch_s=t, spo2_pct=v) for t, v in values]
        out = list(events(rows, 12, 20))
        self.assertEqual([(int(t.timestamp()), v) for t, v in out], [(14, 98), (13, 97)])
        self.assertTrue(all(t.tzinfo == timezone.utc for t, _ in out))

    def test_spot_checks_and_continuous_data_overlap(self):
        client = Mock()
        client.spo2.return_value = SimpleNamespace(
            records=[SimpleNamespace(epoch_s=15, spo2_pct=97)], notes=[]
        )
        client.raw_window.return_value = SimpleNamespace(
            raw=[
                {"time": 15, "value": {"time": 15, "spo2": 97}},
                {"time": 17, "value": {"time": 17, "spo2": 99}},
                {"time": 18, "value": {"time": 16, "spo2": 96}},
            ],
            notes=[],
        )
        rows, partial = read_window(client, 10, 20)
        self.assertEqual([(t.timestamp(), v) for t, v in rows], [(15, 97), (17, 99)])
        self.assertTrue(partial)
        client.raw_window.assert_called_once_with("single_spo2", 10, 20)

    def test_no_records(self):
        self.assertEqual(list(events([], 12, 20)), [])


if __name__ == "__main__":
    unittest.main()

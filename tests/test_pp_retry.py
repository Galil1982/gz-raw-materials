"""Only transient Sina transport failures receive one bounded retry."""
import io
import sys
import types
import unittest
from contextlib import redirect_stdout
from datetime import date
from unittest.mock import Mock, call, patch

import pandas as pd
from requests import Response
from requests.exceptions import ConnectionError, HTTPError, ReadTimeout, Timeout

import fetch


class PpRetryTests(unittest.TestCase):
    expected_call = call(symbol="PP0", start_date="20250210", end_date="20250214")

    @staticmethod
    def frame():
        return pd.DataFrame({"日期": [pd.Timestamp("2025-02-10"), pd.Timestamp("2025-02-11")],
                             "收盘价": [7200.1, 7201.2]})

    @staticmethod
    def forbidden():
        response = Response()
        response.status_code = 403
        return HTTPError("synthetic HTTP 403", response=response)

    def source_context(self, effects):
        module = types.ModuleType("akshare")
        module.__version__ = "synthetic-fixture"
        module.futures_main_sina = Mock(side_effect=effects)
        return module

    def setUp(self):
        for name, value in (("START", date(2025, 2, 10)), ("TODAY", date(2025, 2, 14))):
            patched = patch.object(fetch, name, value)
            patched.start()
            self.addCleanup(patched.stop)
        paused = patch.object(fetch.time, "sleep")
        self.sleep = paused.start()
        self.addCleanup(paused.stop)
        output = redirect_stdout(io.StringIO())
        output.__enter__()
        self.addCleanup(output.__exit__, None, None, None)

    def collect(self, module):
        with patch.dict(sys.modules, {"akshare": module}):
            return fetch.akshare_pp()

    def test_success_uses_one_call_without_delay(self):
        source = self.source_context([self.frame()])
        self.assertEqual(self.collect(source), {date(2025, 2, 10): 7200.1,
                                               date(2025, 2, 11): 7201.2})
        self.assertEqual(source.futures_main_sina.call_args_list, [self.expected_call])
        self.sleep.assert_not_called()

    def test_transient_failure_recovers_once_after_one_second(self):
        for error in (ReadTimeout("synthetic read timeout"), Timeout("synthetic timeout"),
                      ConnectionError("synthetic connection loss")):
            self.sleep.reset_mock()
            source = self.source_context([error, self.frame()])
            with self.subTest(error=type(error).__name__):
                self.assertEqual(len(self.collect(source)), 2)
                self.assertEqual(source.futures_main_sina.call_args_list, [self.expected_call] * 2)
                self.sleep.assert_called_once_with(1)

    def test_second_transient_failure_raises_without_a_third_call(self):
        for first, second in ((ReadTimeout("first"), ReadTimeout("second")),
                              (ConnectionError("first"), Timeout("second"))):
            self.sleep.reset_mock()
            source = self.source_context([first, second, self.frame()])
            with self.subTest(first=type(first).__name__), self.assertRaises(type(second)) as raised:
                self.collect(source)
            self.assertIs(raised.exception, second)
            self.assertEqual(source.futures_main_sina.call_args_list, [self.expected_call] * 2)
            self.sleep.assert_called_once_with(1)

    def test_http_403_and_other_nontransport_errors_are_not_retried(self):
        for error in (self.forbidden(), ValueError("synthetic invalid provider content"),
                      HTTPError("synthetic HTTP 500")):
            self.sleep.reset_mock()
            source = self.source_context([error, self.frame()])
            with self.subTest(error=str(error)), self.assertRaises(type(error)) as raised:
                self.collect(source)
            self.assertIs(raised.exception, error)
            self.assertEqual(source.futures_main_sina.call_args_list, [self.expected_call])
            self.sleep.assert_not_called()

    def test_invalid_dataframes_fail_without_retry(self):
        invalid = ((pd.DataFrame({"日期": [], "收盘价": []}), ValueError),
                   (pd.DataFrame({"日期": ["2025-02-11"], "收盘价": [0.0]}), ValueError),
                   (pd.DataFrame({"日期": ["2025-02-11"], "收盘价": [float("nan")]}), ValueError),
                   (pd.DataFrame({"other": [1]}), KeyError))
        for frame, error in invalid:
            self.sleep.reset_mock()
            source = self.source_context([frame, self.frame()])
            with self.subTest(columns=list(frame.columns)), self.assertRaises(error):
                self.collect(source)
            self.assertEqual(source.futures_main_sina.call_args_list, [self.expected_call])
            self.sleep.assert_not_called()

    def test_fatal_error_after_one_transient_failure_still_stops(self):
        error = self.forbidden()
        source = self.source_context([ReadTimeout("first"), error, self.frame()])
        with self.assertRaises(HTTPError) as raised:
            self.collect(source)
        self.assertIs(raised.exception, error)
        self.assertEqual(source.futures_main_sina.call_args_list, [self.expected_call] * 2)
        self.sleep.assert_called_once_with(1)

    def test_invalid_data_after_transient_recovery_is_not_fetched_again(self):
        invalid = pd.DataFrame({"日期": ["not-a-date"], "收盘价": [7200.1]})
        source = self.source_context([ConnectionError("first"), invalid, self.frame()])
        with self.assertRaises(ValueError):
            self.collect(source)
        self.assertEqual(source.futures_main_sina.call_args_list, [self.expected_call] * 2)
        self.sleep.assert_called_once_with(1)


if __name__ == "__main__":
    unittest.main()

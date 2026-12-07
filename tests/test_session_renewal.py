import asyncio
import http.client
import http.server
import json
import threading
import unittest
from unittest.mock import Mock

from server import ConsoleControl, NoVNCHandler, WebSocketProxy


class SessionRenewalTests(unittest.TestCase):
    def setUp(self):
        self.previous = {
            "username": "old-ticket",
            "password": "old-ticket",
            "vnc_port": 5900,
        }
        self.replacement = {
            "username": "new-ticket",
            "password": "new-ticket",
            "vnc_port": 5901,
        }
        self.refresh = Mock()
        self.handler = type("TestHandler", (NoVNCHandler,), {
            "bmc_host": "bmc.example",
            "bmc_scheme": "https",
            "bmc_sid": "old-sid",
            "session_info": self.previous,
            "ws_port": 6080,
            "proxy": WebSocketProxy("127.0.0.1", 0, "bmc.example", 5900),
            "renew_bmc_session": staticmethod(self.refresh),
        })
        self.httpd = http.server.HTTPServer(("127.0.0.1", 0), self.handler)
        serving = threading.Thread(target=self.httpd.serve_forever, kwargs={"poll_interval": 0.01})
        serving.start()
        self.addCleanup(serving.join)
        self.addCleanup(self.httpd.server_close)
        self.addCleanup(self.httpd.shutdown)

    def request(self, method, path, headers=None):
        conn = http.client.HTTPConnection(*self.httpd.server_address, timeout=2)
        try:
            conn.request(method, path, headers=headers or {})
            response = conn.getresponse()
            return response.status, json.load(response)
        finally:
            conn.close()

    def renew(self, **headers):
        return self.request("POST", "/api/session/renew", {
            "Content-Type": "application/json",
            **headers,
        })

    def test_recovers_after_unavailable_bmc_without_restarting_viewer(self):
        self.refresh.side_effect = [(None, None, None), (self.replacement, "https", "new-sid")]
        self.assertEqual(self.renew()[0], 503)
        self.assertEqual(self.request("GET", "/api/session")[1]["session"], self.previous)
        self.assertEqual(self.handler.proxy.target_port, 5900)

        status, payload = self.renew()
        self.assertEqual(status, 200)
        self.assertEqual(payload["session"], self.replacement)
        self.assertEqual(self.request("GET", "/api/session")[1], payload)
        self.assertEqual(self.handler.proxy.target_port, 5901)
        self.assertEqual(self.handler.bmc_sid, "new-sid")
        self.assertEqual(self.refresh.call_count, 2)
        for call in self.refresh.call_args_list:
            self.assertEqual(call.kwargs, {"https_only": True})

    def test_will_not_renew_while_another_viewer_is_connected(self):
        async def check_active_relay():
            connected = asyncio.Event()
            release = asyncio.Event()

            async def relay(_websocket):
                connected.set()
                await release.wait()

            proxy = self.handler.proxy
            proxy._proxy_connection = relay
            task = asyncio.create_task(proxy.proxy_handler(None))
            try:
                await asyncio.wait_for(connected.wait(), 1)
                status, _ = await asyncio.to_thread(self.renew)
                self.assertEqual(status, 409)
                self.refresh.assert_not_called()
            finally:
                release.set()
                await task

        asyncio.run(check_active_relay())

    def test_cross_origin_request_cannot_trigger_login(self):
        self.assertEqual(self.renew(Origin="https://elsewhere.example")[0], 403)
        self.refresh.assert_not_called()

    def test_direct_or_jnlp_mode_reuses_existing_session(self):
        self.handler.renew_bmc_session = None
        status, payload = self.renew()
        self.assertEqual(status, 200)
        self.assertEqual(payload["session"], self.previous)
        self.refresh.assert_not_called()

    def test_only_controller_can_read_or_renew_the_session(self):
        self.handler.proxy.console_control = ConsoleControl()
        self.handler.proxy.console_control.token = 'current-controller'
        self.assertEqual(self.request('GET', '/api/session')[0], 403)
        self.assertEqual(self.renew()[0], 403)
        self.assertEqual(self.request('POST', '/api/power/reset')[0], 403)
        self.refresh.assert_not_called()

        headers = {'X-Console-Controller': 'current-controller'}
        self.assertEqual(self.request('GET', '/api/session', headers)[1]['session'], self.previous)

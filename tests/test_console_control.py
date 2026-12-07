import asyncio
import json
import unittest

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from server import ConsoleControl, WebSocketProxy


class ConsoleControlTests(unittest.IsolatedAsyncioTestCase):
    async def test_two_browsers_share_video_and_handoff_one_relay(self):
        relay_open = asyncio.Event()
        connections = 0

        async def relay(websocket):
            nonlocal connections
            self.assertEqual(connections, 0)
            connections += 1
            relay_open.set()
            try:
                await websocket.wait_closed()
            finally:
                connections -= 1

        control = ConsoleControl()
        proxy = WebSocketProxy("127.0.0.1", 0, "127.0.0.1", 5900,
                               console_control=control, web_port=8080)
        proxy._proxy_connection = relay
        server = await proxy.start()
        self.addAsyncCleanup(server.wait_closed)
        self.addCleanup(server.close)
        url = f"ws://127.0.0.1:{server.sockets[0].getsockname()[1]}"
        control_url = url + "/console/control"
        origin = "http://127.0.0.1:8080"

        def browser(uri, *, page_origin=origin):
            return connect(uri, origin=page_origin, subprotocols=["binary"])

        async def event(peer, kind):
            while True:
                message = json.loads(await asyncio.wait_for(peer.recv(), 2))
                if message["type"] == kind:
                    return message

        async with browser(control_url, page_origin="https://elsewhere.example") as unrelated:
            with self.assertRaises(ConnectionClosed):
                await asyncio.wait_for(unrelated.recv(), 2)

        async with browser(control_url) as first:
            initial = await event(first, "controller")
            first_url = url + "/?controller=" + initial["token"]
            async with browser(first_url) as first_relay:
                await asyncio.wait_for(relay_open.wait(), 2)
                async with browser(control_url) as second:
                    await event(second, "observer")
                    async with browser(url) as observer_relay:
                        with self.assertRaises(ConnectionClosed):
                            await asyncio.wait_for(observer_relay.recv(), 2)
                    async with browser(first_url) as duplicate:
                        with self.assertRaises(ConnectionClosed):
                            await asyncio.wait_for(duplicate.recv(), 2)
                    self.assertEqual(connections, 1)

                    await first.send(b"example console frame")
                    self.assertEqual(await asyncio.wait_for(second.recv(), 2), b"example console frame")

                    await second.send("request")
                    await event(first, "request")
                    await first.send("deny")
                    await event(second, "denied")
                    self.assertTrue(control.controls(initial["token"]))

                    await second.send("request")
                    await event(first, "request")
                    await first.send("allow")
                    await event(first, "observer")
                    granted = await event(second, "controller")
                    self.assertTrue(granted["renew"])
                    await asyncio.wait_for(first_relay.wait_closed(), 2)
                    self.assertEqual(connections, 0)
                    self.assertFalse(control.controls(initial["token"]))

                    relay_open.clear()
                    async with browser(url + "/?controller=" + granted["token"]):
                        await asyncio.wait_for(relay_open.wait(), 2)
                        self.assertEqual(connections, 1)
                        await first.send("take")
                        await event(second, "observer")
                        await event(first, "controller")
                        self.assertEqual(connections, 0)

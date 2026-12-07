import asyncio
import unittest

from websockets.asyncio.client import connect
from websockets.exceptions import ConnectionClosed

from server import WebSocketProxy


class ProxyDisconnectTests(unittest.IsolatedAsyncioTestCase):
    async def start_proxy(self, handle_bmc):
        bmc = await asyncio.start_server(handle_bmc, "127.0.0.1", 0)
        self.addAsyncCleanup(bmc.wait_closed)
        self.addCleanup(bmc.close)
        proxy = WebSocketProxy("127.0.0.1", 0, "127.0.0.1", bmc.sockets[0].getsockname()[1])
        ws_server = await proxy.start()
        self.addAsyncCleanup(ws_server.wait_closed)
        self.addCleanup(ws_server.close)
        return f"ws://127.0.0.1:{ws_server.sockets[0].getsockname()[1]}"

    async def handshake_bmc(self, reader, writer):
        writer.write(b"RFB 003.008\n")
        await writer.drain()
        await reader.readexactly(12)
        writer.write(b"\x01\x01")
        await writer.drain()
        await reader.readexactly(1)

    async def handshake_client(self, websocket):
        await websocket.recv()
        await websocket.send(b"RFB 003.008\n")
        await websocket.recv()
        await websocket.send(b"\x01")

    async def test_bmc_disconnect_closes_websocket(self):
        async def handle_bmc(reader, writer):
            try:
                await self.handshake_bmc(reader, writer)
                writer.write(b"final update")
                await writer.drain()
            finally:
                writer.close()
                await writer.wait_closed()

        uri = await self.start_proxy(handle_bmc)
        async with connect(uri, subprotocols=["binary"]) as websocket:
            await self.handshake_client(websocket)
            self.assertEqual(await asyncio.wait_for(websocket.recv(), 2), b"final update")
            with self.assertRaises(ConnectionClosed):
                await asyncio.wait_for(websocket.recv(), 2)

    async def test_browser_disconnect_closes_bmc_socket(self):
        bmc_closed = asyncio.Event()

        async def handle_bmc(reader, writer):
            try:
                await self.handshake_bmc(reader, writer)
                if await reader.read() == b"":
                    bmc_closed.set()
            finally:
                writer.close()
                await writer.wait_closed()

        uri = await self.start_proxy(handle_bmc)
        async with connect(uri, subprotocols=["binary"]) as websocket:
            await self.handshake_client(websocket)
        await asyncio.wait_for(bmc_closed.wait(), 2)

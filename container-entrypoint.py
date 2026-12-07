import argparse
import asyncio
import getpass
import sys

import server


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--bmc-host")
    options = parser.parse_args()
    bmc_host = options.bmc_host or input("BMC address: ").strip()
    if not bmc_host:
        parser.error("a BMC address is required")
    username = input("BMC username: ")
    password = getpass.getpass("BMC password: ")
    sys.argv = [
        "server.py",
        f"--bmc-host={bmc_host}",
        f"--username={username}",
        f"--password={password}",
        "--https-only",
        "--legacy-tls",
        "--local-browser-only",
    ]
    asyncio.run(server.main())


if __name__ == "__main__":
    main()

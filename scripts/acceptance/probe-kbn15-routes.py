#!/usr/bin/env python3
"""Probe KBN15 snapshot routes until one returns real data (backend warming / queue busy tolerant)."""
import json
import os
import sys
import time
import urllib.error
import urllib.parse
import urllib.request

BASE = "http://127.0.0.1:8080"


def req(path, token=None, method="GET", body=None):
    request = urllib.request.Request(BASE + path, method=method)
    request.add_header("Content-Type", "application/json")
    if token:
        request.add_header("Authorization", "Bearer " + token)
    data = json.dumps(body).encode() if body is not None else None
    try:
        with urllib.request.urlopen(request, data, timeout=180) as response:
            return response.status, response.read().decode()
    except urllib.error.HTTPError as error:
        return error.code, error.read().decode()
    except Exception as error:  # noqa: BLE001
        return 0, str(error)


_, text = req("/api/v1/auth/token", method="POST", body={"account": "admin", "password": os.environ["ACC_PASS"]})
token = json.loads(text)["accessToken"]
_, text = req("/api/v1/dashboards/BOARD_TEST_STATUS_MONITOR/routes", token)
routes = [item["routeId"] for item in json.loads(text)]

candidates = [route for route in routes if "~23T05" in route]
candidates += [route for route in routes if route.endswith("~V1") or route.endswith("~TS")]
candidates += [route for route in routes if "MESSMT" in route][:20]
seen = set()
ordered = [route for route in candidates if not (route in seen or seen.add(route))]

deadline = time.time() + 900
result = {}
while time.time() < deadline:
    for route in ordered:
        if route in result:
            continue
        status, text = req(
            "/api/v1/dashboards/BOARD_TEST_STATUS_MONITOR/routes/" + urllib.parse.quote(route, safe="") + "/snapshot",
            token,
        )
        if status in (503, 429, 0):
            result[route] = {"status": status}
            continue
        if status != 200:
            result[route] = {"status": status, "body": text[:200]}
            continue
        payload = json.loads(text)
        components = payload.get("components") or (payload.get("data") or {}).get("components") or {}
        summary = {}
        for key, value in (components.items() if isinstance(components, dict) else []):
            rows = None
            if isinstance(value, dict):
                values = value.get("values")
                if isinstance(values, dict):
                    rows = values.get("rows")
                elif isinstance(values, list):
                    rows = values
            summary[key] = len(rows) if isinstance(rows, list) else None
        result[route] = {"status": status, "rows": summary}
        print(json.dumps({route: result[route]}, ensure_ascii=False), flush=True)
    if any(entry.get("status") == 200 and any((count or 0) > 0 for count in (entry.get("rows") or {}).values()) for entry in result.values()):
        break
    time.sleep(20)

with open("/tmp/kbn15-route-probe.json", "w") as handle:
    json.dump(result, handle, ensure_ascii=False, indent=2)
print("done", file=sys.stderr)

#!/usr/bin/env python3
"""Find a KBN15 route whose stationStatus component actually returns rows (real backend)."""
import json
import os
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
# 优先 SMT/板测线体（真实站点命名 23T05U1_MBT*）
ordered = [r for r in routes if "~23T05" in r] + [r for r in routes if "MESSMT" in r or "MES3HSMT" in r]
ordered += [r for r in routes if r not in ordered]
seen = set()
ordered = [r for r in ordered if not (r in seen or seen.add(r))]

best = []
deadline = time.time() + 600
for route in ordered[:60]:
    if time.time() > deadline:
        break
    status, text = req("/api/v1/dashboards/BOARD_TEST_STATUS_MONITOR/routes/" + urllib.parse.quote(route, safe="") + "/snapshot", token)
    if status != 200:
        print(json.dumps({"route": route, "status": status}), flush=True)
        time.sleep(2)
        continue
    payload = json.loads(text)
    components = payload.get("components") or (payload.get("data") or {}).get("components") or {}
    counts = {}
    for key, value in (components.items() if isinstance(components, dict) else []):
        rows = None
        if isinstance(value, dict):
            values = value.get("values")
            rows = values.get("rows") if isinstance(values, dict) else (values if isinstance(values, list) else None)
        counts[key] = len(rows) if isinstance(rows, list) else None
    print(json.dumps({"route": route, "counts": counts}, ensure_ascii=False), flush=True)
    station = counts.get("stationStatus") or 0
    details = counts.get("details") or 0
    if station > 0 or details > 0:
        best.append({"route": route, "counts": counts})
        if station >= 10:
            break
    time.sleep(1)

with open("/tmp/kbn15-station-probe.json", "w") as handle:
    json.dump(best, handle, ensure_ascii=False, indent=2)
print("BEST", json.dumps(best, ensure_ascii=False), flush=True)

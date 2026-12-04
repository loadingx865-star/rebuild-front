#!/usr/bin/env bash
# Minimal local backend for HMI_WORK_ORDER_WIP Portal filters (fixture data, no Oracle).
# Usage: ./scripts/start-hmi-work-order-backend-fixture.sh
set -euo pipefail

SCRIPT_DIR=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)
FRONTEND_ROOT=$(cd -- "$SCRIPT_DIR/.." && pwd)
BACKEND_ROOT=${KANBAN_BACKEND_ROOT:-"$FRONTEND_ROOT/../lct-it-kanban-backend-0781149"}
APP_JAR="$BACKEND_ROOT/kanban-application/target/kanban-application-0.0.1-SNAPSHOT.jar"
HMI_YML="$BACKEND_ROOT/deploy/application-hmi-work-order-real.example.yml"
FIXTURE_SCRIPT="$BACKEND_ROOT/deploy/scripts/apply-hmi-work-order-real-fixture.sh"
LOG_FILE=${KANBAN_FIXTURE_LOG:-/tmp/kanban-kbn13-fixture-8080.log}
SERVER_PORT=${SERVER_PORT:-8080}

if [[ ! -f "$APP_JAR" ]]; then
  echo "Missing jar: $APP_JAR" >&2
  echo "Build backend: ./mvnw -q -pl kanban-application -am package -DskipTests" >&2
  exit 2
fi

if lsof -i ":${SERVER_PORT}" -sTCP:LISTEN >/dev/null 2>&1; then
  echo "Port ${SERVER_PORT} already in use. Stop the existing JVM or set SERVER_PORT." >&2
  exit 2
fi

if [[ "${KBN13_SKIP_FIXTURE:-false}" != "true" && -x "$FIXTURE_SCRIPT" ]]; then
  echo "Applying KBN-13 IAM/metadata fixture..." >&2
  bash "$FIXTURE_SCRIPT" || {
    echo "WARNING: fixture apply failed; routes may be empty until apply-hmi-work-order-real-fixture.sh succeeds." >&2
  }
fi

echo "Starting KBN-13 fixture backend on ${SERVER_PORT} (log: ${LOG_FILE})" >&2

nohup java \
  -Doracle.jdbc.fanEnabled=false \
  -jar "$APP_JAR" \
  --spring.config.import="optional:file://${HMI_YML}" \
  --server.port="${SERVER_PORT}" \
  --management.server.port="$((SERVER_PORT + 1))" \
  --kanban.kbn01.enabled=false \
  --kanban.kbn02.enabled=false \
  --kanban.kbn03.enabled=false \
  --kanban.kbn04.enabled=false \
  --kanban.kbn05.enabled=true \
  --kanban.kbn05.local-fixture.enabled=true \
  --kanban.kbn06.enabled=false \
  --kanban.kbn07.enabled=false \
  --kanban.kbn08.enabled=false \
  --kanban.kbn09.enabled=false \
  --kanban.kbn13.enabled=true \
  --kanban.kbn13.local-fixture.enabled=true \
  --kanban.kbn15.enabled=false \
  --kanban.kbn16.enabled=false \
  --kanban.kbn17.enabled=false \
  --kanban.kbn18.enabled=false \
  --kanban.equipment-maintenance.enabled=false \
  --kanban.smt-paste-head-usage.enabled=false \
  --kanban.smt-suction-nozzle-usage.enabled=false \
  --kanban.feeder-maintenance-warning.enabled=false \
  --kanban.stencil-status.enabled=false \
  --kanban.source-wiring.enabled=false \
  --kanban.metadata.jdbc-url='jdbc:mysql://127.0.0.1:3306/kanban_meta?useSSL=false&allowPublicKeyRetrieval=true&serverTimezone=UTC' \
  --kanban.metadata.username=kanban \
  --kanban.metadata.password=kanban_local \
  --kanban.cache.redis.enabled=true \
  --spring.data.redis.host=127.0.0.1 \
  --spring.data.redis.port=6379 \
  --kanban.refresh.enabled=true \
  --kanban.refresh.scan-interval=30s \
  --kanban.refresh.heartbeat-interval=30s \
  --kanban.refresh.instance-id=kbn13-fixture-local \
  --kanban.security.local-auth.enabled=true \
  --kanban.security.local-management-permit=true \
  --kanban.security.cors.enabled=true \
  --kanban.security.cors.allowed-origins='http://localhost:5173,http://127.0.0.1:5173' \
  >"$LOG_FILE" 2>&1 &

echo "PID $! — wait ~5s then open Portal (login admin / 口令见环境变量 PORTAL_ADMIN_PASSWORD，不入库)" >&2

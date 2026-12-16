#!/bin/sh
# Disposable single-job fixture. Start after checkout so pulls can use ci-pull.
set -eu
image=$(sh tools/ci-pull.sh "$1")
docker run -d --name anka-fixture -p 127.0.0.1:5432:5432 \
  -e POSTGRES_USER -e POSTGRES_DB -e POSTGRES_PASSWORD \
  --health-cmd 'pg_isready -U "$POSTGRES_USER" -d "$POSTGRES_DB" -h 127.0.0.1' \
  --health-interval 5s --health-timeout 5s --health-retries 10 "$image"
for attempt in $(seq 1 60); do
  case $(docker inspect -f '{{.State.Health.Status}}' anka-fixture) in
    healthy) exit 0 ;;
    unhealthy) break ;;
  esac
  sleep 1
done
docker logs anka-fixture >&2
exit 1

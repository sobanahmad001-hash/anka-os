#!/bin/sh
set -eu
# Dedicated disposable names, no host ports, no persistent mounts or production secrets.
network=anka-editable-draft-qa-$$
db=anka-editable-draft-db-$$
wp=anka-editable-draft-wp-$$
cleanup() { docker rm -f "$wp" "$db" >/dev/null 2>&1 || true; docker network rm "$network" >/dev/null 2>&1 || true; }
trap cleanup EXIT
db_image=mariadb@sha256:a8992b5e5404d11e03c54a31d0c1bdea3fd116d283aa6d1a627551f29045309b
wp_image=wordpress@sha256:9b46af6a41fd0dcb2e5cf85033a6350d05010356847ede1cfcac5cf94292eb26
if [ "${GITHUB_ACTIONS:-}" = true ]; then
  db_image=$(sh tools/ci-pull.sh "$db_image")
  wp_image=$(sh tools/ci-pull.sh "$wp_image")
fi
docker network create --internal "$network" >/dev/null
docker run -d --name "$db" --network "$network" --tmpfs /var/lib/mysql -e MARIADB_ROOT_PASSWORD=synthetic-local-only -e MARIADB_DATABASE=wordpress "$db_image" >/dev/null
docker run -d --name "$wp" --network "$network" -v "$PWD:/candidate:ro" -e WORDPRESS_DB_HOST="$db" -e WORDPRESS_DB_USER=root -e WORDPRESS_DB_PASSWORD=synthetic-local-only -e WORDPRESS_DB_NAME=wordpress -e WORDPRESS_CONFIG_EXTRA="define('WP_ENVIRONMENT_TYPE','staging');" "$wp_image" >/dev/null
i=0
until docker exec "$db" mariadb -h127.0.0.1 -uroot -psynthetic-local-only -e 'SELECT 1' wordpress >/dev/null 2>&1; do
 i=$((i+1)); [ "$i" -lt 30 ] || exit 1; sleep 1
done
# The WordPress entrypoint copies core and writes wp-config after container start.
# Database readiness alone does not mean that WordPress has finished bootstrapping.
i=0
until docker exec "$wp" php -r 'define("WP_INSTALLING",true); require "/var/www/html/wp-load.php"; exit(defined("WP_CONTENT_DIR") ? 0 : 1);' >/dev/null 2>&1; do
 i=$((i+1)); [ "$i" -lt 60 ] || exit 1; sleep 1
done
# Optionally exercise the receiver on its reviewed release using cached WordPress core.
# Only the disposable container's WordPress tree is changed.
if [ -n "${ANKA_TEST_WORDPRESS_ZIP:-}" ]; then
 docker cp "$ANKA_TEST_WORDPRESS_ZIP" "$wp:/tmp/anka-cached-core.zip"
 docker exec "$wp" php -r '$z=new ZipArchive();if($z->open("/tmp/anka-cached-core.zip")!==true||!$z->extractTo("/tmp/anka-test-core"))exit(1);'
 docker exec "$wp" cp -a /tmp/anka-test-core/wordpress/. /var/www/html/
fi
docker exec "$wp" php -l /candidate/wordpress/anka-drafts/anka-drafts.php
result=$(docker exec "$wp" php /candidate/tools/test-editable-wordpress.php) || { printf '%s\n' "$result"; exit 1; }
printf '%s\n' "$result"
printf '%s\n' "$result" | grep -q '"passed":true'
# Generate the full native design with the broker renderer. Exercise the same editable blocks in real WordPress.
python3 -B -c 'import sys,json;sys.path.insert(0,"services/chatgpt-broker");from native_website_drafts import render_blocks;print(render_blocks(json.load(open("services/chatgpt-broker/fixtures/homepage225.json"))["evidence"]["design"]["proposal"],{}),end="")' | docker exec -i "$wp" sh -c 'cat >/tmp/anka-native-generated-blocks'

docker exec "$wp" php /candidate/tools/test-production-host-drafts.php
docker exec "$wp" php /candidate/tools/test-paired-page-draft.php
docker exec "$wp" php /candidate/tools/test-page-seo-wordpress.php

docker exec "$wp" php /candidate/tools/test-native-wordpress-media.php
python3 -B -c 'import sys;sys.path.insert(0,"services/chatgpt-broker");from test_figma_website_drafts import build_fixture;from figma_website_drafts import render_build;print(render_build(build_fixture()),end="")' | docker exec -i "$wp" sh -c 'cat >/tmp/anka-figma-generated-blocks'
docker exec "$wp" php /candidate/tools/test-figma-wordpress-drafts.php

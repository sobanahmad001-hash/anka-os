#!/bin/sh
set -eu
# From the repository root, on a Docker host with the pinned images and cached core.
# Generates a new signing key inside the disposable container. Only its public half
# reaches the real ZIP builder. No published ports or access to outside networks.
expected_core=${ANKA_TEST_WORDPRESS_VERSION:-7.1.3}
case "$expected_core" in 7.1.3|7.1.5) ;; *) echo "Select a reviewed fixture version." >&2; exit 1;; esac
network=anka-installed-connector-$$
wp=$network-wp
db=$network-db
package=outputs/$network-FIXTURE-ONLY.zip
cleanup() {
 docker rm -f "$wp" "$db" >/dev/null 2>&1 || true
 docker network rm "$network" >/dev/null 2>&1 || true
 rm -f -- "$package"
}
[ ! -e "$package" ]
trap cleanup EXIT
db_image=mariadb@sha256:a8992b5e5404d11e03c54a31d0c1bdea3fd116d283aa6d1a627551f29045309b
wp_image=wordpress@sha256:9b46af6a41fd0dcb2e5cf85033a6350d05010356847ede1cfcac5cf94292eb26
if [ "${GITHUB_ACTIONS:-}" = true ]; then
  db_image=$(sh tools/ci-pull.sh "$db_image")
  wp_image=$(sh tools/ci-pull.sh "$wp_image")
fi
docker network create --internal "$network" >/dev/null
docker run -d --name "$db" --network "$network" --tmpfs /var/lib/mysql -e MARIADB_ROOT_PASSWORD=disposable-local-only -e MARIADB_DATABASE=wordpress "$db_image" >/dev/null
docker run -d --name "$wp" --network "$network" -v "$PWD:/candidate:ro" -e WORDPRESS_DB_HOST="$db" -e WORDPRESS_DB_USER=root -e WORDPRESS_DB_PASSWORD=disposable-local-only -e WORDPRESS_DB_NAME=wordpress -e WORDPRESS_CONFIG_EXTRA="define('WP_ENVIRONMENT_TYPE','production'); define('DISABLE_WP_CRON',true); define('WP_HTTP_BLOCK_EXTERNAL',true); define('FS_METHOD','direct');" "$wp_image" >/dev/null
i=0
until docker exec "$db" mariadb -h127.0.0.1 -uroot -pdisposable-local-only -e 'SELECT 1' wordpress >/dev/null 2>&1 && docker exec "$wp" test -s /var/www/html/wp-config.php; do
 i=$((i+1)); [ "$i" -lt 60 ] || exit 1; sleep 1
done
if [ -n "${ANKA_TEST_WORDPRESS_ZIP:-}" ]; then
 docker cp "$ANKA_TEST_WORDPRESS_ZIP" "$wp:/tmp/anka-cached-core.zip"
 docker exec "$wp" php -r '$z=new ZipArchive();if($z->open("/tmp/anka-cached-core.zip")!==true||!$z->extractTo("/tmp/anka-test-core"))exit(1);'
 docker exec "$wp" cp -a /tmp/anka-test-core/wordpress/. /var/www/html/
fi
docker exec "$wp" php -r 'require "/var/www/html/wp-includes/version.php"; if ($wp_version!==$argv[1]) {fwrite(STDERR,"Unexpected fixture core ".$wp_version."\n");exit(1);}' "$expected_core"
docker exec "$wp" chown -R www-data:www-data /var/www/html
docker exec "$wp" sh -ec 'openssl req -x509 -nodes -newkey rsa:2048 -days 1 -keyout /tmp/anka-local-site.key -out /tmp/anka-local-site.crt -subj "/CN=anka-connector.test" -addext "subjectAltName=DNS:anka-connector.test" 2>/dev/null
 sed -i "s#/etc/ssl/certs/ssl-cert-snakeoil.pem#/tmp/anka-local-site.crt#g;s#/etc/ssl/private/ssl-cert-snakeoil.key#/tmp/anka-local-site.key#g" /etc/apache2/sites-available/default-ssl.conf
 a2enmod ssl >/dev/null; a2ensite default-ssl >/dev/null; apache2ctl -k graceful'
ANKA_PAIRING_PUBLIC_KEY=$(docker exec "$wp" php -r '$kp=sodium_crypto_sign_keypair(); file_put_contents("/tmp/anka-local-signing",sodium_crypto_sign_secretkey($kp)); chmod("/tmp/anka-local-signing",0600);echo base64_encode(sodium_crypto_sign_publickey($kp));')
export ANKA_PAIRING_PUBLIC_KEY
if command -v node >/dev/null; then
 node tools/package-wordpress-connector.mjs "$package"
else
 WSLENV="ANKA_PAIRING_PUBLIC_KEY${WSLENV:+:$WSLENV}" node.exe tools/package-wordpress-connector.mjs "$package"
fi
docker cp "$package" "$wp:/tmp/anka-connector.zip"
docker exec "$wp" php /candidate/tools/test-installed-connector.php install-site
if ! docker exec "$wp" php /candidate/tools/test-installed-connector.php verify; then
 # Show PHP error class, message and source location only; access logs contain one-time nonces.
 docker logs "$wp" 2>&1 | grep -E 'PHP Fatal error:|PHP Parse error:' | sed -E 's/.*(PHP (Fatal|Parse) error:)/\1/;s/\\nStack trace:.*//;s/, referer:.*//' || true
 exit 1
fi

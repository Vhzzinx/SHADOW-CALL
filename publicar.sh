#!/bin/sh
# Executar na pasta do projeto, em um servidor Linux com IPv4 público.
set -eu
if [ "$#" -ne 2 ]; then echo "Uso: sh publicar.sh dominio IPv4-publico"; exit 1; fi
domain=$1
ip=$2
case "$domain" in ''|*[!a-zA-Z0-9.-]*) echo "Domínio inválido"; exit 1;; esac
case "$ip" in ''|*[!0-9.]*) echo "IPv4 inválido"; exit 1;; esac
if [ -e .env ] || [ -e turnserver.conf ]; then
  echo "Configuração existente. Para iniciar novamente, execute docker compose --profile relay up -d --build."
  exit 1
fi
command -v openssl >/dev/null
docker compose version >/dev/null
umask 077
secret=$(openssl rand -hex 32)
cat > .env <<EOF
DOMAIN=$domain
TURN_SECRET=$secret
TURN_URLS=turn:$domain:3478?transport=udp,turn:$domain:3478?transport=tcp
EOF
cat > turnserver.conf <<EOF
realm=$domain
external-ip=$ip
listening-port=3478
min-port=49160
max-port=49260
fingerprint
use-auth-secret
static-auth-secret=$secret
no-cli
no-tls
no-dtls
no-multicast-peers
denied-peer-ip=0.0.0.0-0.255.255.255
denied-peer-ip=10.0.0.0-10.255.255.255
denied-peer-ip=127.0.0.0-127.255.255.255
denied-peer-ip=169.254.0.0-169.254.255.255
denied-peer-ip=172.16.0.0-172.31.255.255
denied-peer-ip=192.168.0.0-192.168.255.255
denied-peer-ip=::1
denied-peer-ip=fc00::-fdff:ffff:ffff:ffff:ffff:ffff:ffff:ffff
total-quota=200
user-quota=20
EOF
docker compose --profile relay up -d --build

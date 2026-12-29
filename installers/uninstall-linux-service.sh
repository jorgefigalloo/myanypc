#!/usr/bin/env bash
set -e

echo "=================================================================="
echo "  AnyPC Enterprise v4.2.0 — Desinstalador Servicio Linux (systemd)"
echo "=================================================================="

if [ "$(id -u)" -ne 0 ]; then
  echo "[ERROR] Ejecuta con sudo: sudo bash $0"
  exit 1
fi

PURGE=0
for arg in "$@"; do
  if [ "$arg" = "--purge" ]; then
    PURGE=1
  fi
done

systemctl disable --now anypc.service >/dev/null 2>&1 || true
rm -f /etc/systemd/system/anypc.service
systemctl daemon-reload

if [ "$PURGE" -eq 1 ]; then
  rm -rf /etc/anypc /opt/anypc
  echo "[LISTO] Servicio, binarios (/opt/anypc) y configuración (/etc/anypc) eliminados."
else
  echo "[LISTO] Servicio systemd detenido y eliminado."
  echo "        Se conservó /etc/anypc/config.json (usa --purge para borrarlo también)."
fi

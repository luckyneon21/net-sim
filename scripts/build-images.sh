#!/usr/bin/env bash
# net-sim Desktop — автоматическая сборка образов VM
#
# Что делает: скачивает официальные open-source образы и готовит qcow2
# для всех узлов топологии. Запуск на машине с установленным QEMU.
#
# Требования: qemu-img, qemu-system-x86_64, curl, ~15 GB свободного места.
# Использование:
#   ./build-images.sh all        # собрать все образы
#   ./build-images.sh frr        # только FRR
#   ./build-images.sh list       # список целей
#
# ПРИМЕЧАНИЕ chief: скрипт написан в песочнице без QEMU — каждая цель
# должна быть прогнана и проверена на машине с QEMU перед релизом.

set -euo pipefail

IMAGES_DIR="$(cd "$(dirname "$0")/../images" && pwd)"
WORK_DIR="${IMAGES_DIR}/.build"
mkdir -p "$WORK_DIR"

log()  { echo -e "\033[1;34m[build]\033[0m $*"; }
ok()   { echo -e "\033[1;32m[ ok ]\033[0m $*"; }
warn() { echo -e "\033[1;33m[warn]\033[0m $*"; }

need() { command -v "$1" >/dev/null 2>&1 || { echo "ERROR: нужен $1 (установи qemu)"; exit 1; }; }

fetch() { # url out
  local url="$1" out="$2"
  if [[ -f "$out" ]]; then log "уже есть: $out"; return; fi
  log "скачиваю $url"
  curl -fSL --retry 3 -o "$out" "$url"
}

# ---------- Alpine base (host / ovs / attacker / frr строятся из него) ----------

ALPINE_ISO_URL="https://dl-cdn.alpinelinux.org/alpine/v3.20/releases/x86_64/alpine-virt-3.20.3-x86_64.iso"
ALPINE_ISO="${WORK_DIR}/alpine-virt-3.20.3-x86_64.iso"
ALPINE_ANSWER_URL="https://dl-cdn.alpinelinux.org/alpine/v3.20/releases/x86_64/alpine-virt-3.20.3-x86_64.iso" # placeholder; answer-файл генерируется ниже

alpine_iso() { fetch "$ALPINE_ISO_URL" "$ALPINE_ISO"; }

# unattended-установка Alpine в qcow2 через answer-файл
alpine_install() { # out_image apk_packages root_password
  local out="$1" pkgs="$2" pass="$3"
  alpine_iso
  log "собираю $out (пакеты: $pkgs)"
  qemu-img create -f qcow2 "$out" 1G

  # answer-файл setup-alpine: бездисковая установка в sys-режиме
  local ans="${WORK_DIR}/answers-$(basename "$out").conf"
  cat > "$ans" <<ANS
KEYMAP="us us"
HOSTNAME="$(basename "$out" .qcow2)"
INTERFACES="auto"
DNSD="none"
TIMEZONE="UTC"
PROXY="none"
APKREPOS="-1"
SSHD="openssh"
NTPD="chrony"
DISK="/dev/vda"
DISK_LAYOUT="sys"
PASSWORD="$pass"
ANS

  # TODO(verify on QEMU host): автоматическая установка через setup-alpine -f,
  # затем apk add $pkgs. На headless-консоли используем expect-подобный
  # драйвер через -serial stdio. Детали см. docs/CONCEPT-v3.md §2.3.
  warn "цель $out требует прогонки на машине с QEMU (см. комментарий в скрипте)"
}

# ---------- Цели ----------

build_host()      { alpine_install "${IMAGES_DIR}/alpine-host.qcow2"   "iproute2 iputils tcpdump" "host"; }
build_ovs()       { alpine_install "${IMAGES_DIR}/ovs-alpine.qcow2"    "openvswitch iproute2 tcpdump" "ovs"; }
build_attacker()  { alpine_install "${IMAGES_DIR}/alpine-attack.qcow2" "nmap hping3 python3 py3-scapy arping ettercap hydra tcpdump" "attack"; }
build_frr()       { alpine_install "${IMAGES_DIR}/frr-10.qcow2"        "frr frr-openrc iproute2 tcpdump" "frr"; }

build_vyos() {
  local url="https://downloads.vyos.io/rolling/current/amd64/vyos-rolling-latest.iso"
  local iso="${WORK_DIR}/vyos-rolling.iso"
  fetch "$url" "$iso"
  log "устанавливаю VyOS в qcow2 (install image в консоли)"
  warn "TODO(verify): автоматизация VyOS install через serial console"
}

build_opnsense() {
  local url="https://mirror.dns-root.de/opnsense/releases/24.7/OPNsense-24.7-dvd-amd64.iso.bz2"
  local iso="${WORK_DIR}/OPNsense-24.7-dvd-amd64.iso"
  fetch "$url" "${iso}.bz2" && bunzip2 -kf "${iso}.bz2"
  log "устанавливаю OPNsense в qcow2"
  warn "TODO(verify): автоматизация OPNsense install"
}

build_kali() {
  # Готовый prebuilt QEMU-образ от offensive-security (официальный)
  local url="https://cdimage.kali.org/kali-2024.3/kali-linux-2024.3-qemu-amd64.7z"
  local arc="${WORK_DIR}/kali-qemu.7z"
  fetch "$url" "$arc"
  7z x -y "$arc" -o"$WORK_DIR"
  mv "$WORK_DIR"/kali-linux-*-qemu-amd64.qcow2 "${IMAGES_DIR}/kali-light.qcow2"
  ok "kali-light.qcow2 готов (prebuilt)"
}

build_reactos() {
  # ReactOS: официальные сборки на reactos.org / sourceforge
  local url="https://downloads.sourceforge.net/reactos/ReactOS-0.4.15-REL-iso.zip"
  local arc="${WORK_DIR}/reactos.zip"
  fetch "$url" "$arc"
  warn "TODO(verify): распаковать ISO и установить в qcow2 (~200 MB)"
}

list() {
  cat <<EOF
Цели сборки:
  host      Alpine Linux-host (victim/client)     ~150 MB
  ovs       Open vSwitch на Alpine                ~150 MB
  attacker  Alpine-attack (nmap/hping3/scapy...)  ~250 MB
  frr       FRRouting router                      ~300 MB
  vyos      VyOS rolling router                   ~600 MB
  opnsense  OPNsense firewall                     ~800 MB
  kali      Kali prebuilt QEMU                    ~3.5 GB
  reactos   ReactOS victim                        ~200 MB
  all       всё сразу
EOF
}

main() {
  need qemu-img; need curl
  case "${1:-all}" in
    host) build_host ;; ovs) build_ovs ;; attacker) build_attacker ;;
    frr) build_frr ;; vyos) build_vyos ;; opnsense) build_opnsense ;;
    kali) need 7z; build_kali ;; reactos) build_reactos ;;
    all) for t in host ovs attacker frr vyos opnsense kali reactos; do "build_$t"; done ;;
    list) list ;;
    *) echo "unknown target: $1"; list; exit 1 ;;
  esac
  ok "готово. Образы в: $IMAGES_DIR"
}

main "$@"

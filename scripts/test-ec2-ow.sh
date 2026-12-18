#!/usr/bin/env bash
# Run from the project root after package:ec2. No real sudo, service or network.
set -euo pipefail
bash -n outputs/ow
(cd outputs && sha256sum -c ourworld-ec2.tar.gz.sha256)
export root
root=$(mktemp -d "$PWD/.ow-test.XXXXXXXX")
trap 'rm -rf -- "$root"' EXIT
export HOME="$root"
sed -e 's|^app=.*|app="$root/app"|' -e 's|^history=.*|history="$root/history"|' \
  -e 's|^data=.*|data="$root/maps"|' -e 's|^envfile=.*|envfile="$root/env"|' \
  -e 's|^unit=.*|unit="$root/service"|' -e 's|^site=.*|site="$root/site"|' \
  -e 's|^(( EUID != 0 )).*|:|' outputs/ow > "$root/ow"
cd "$root"
mkdir -p app pkg/{server,dist,deploy/ec2,docs,shared,scripts}
echo secret > env
echo nginx > site
echo '{}' > pkg/package-lock.json
echo '{"type":"module"}' > pkg/package.json
echo service > pkg/deploy/ec2/ourworld.service
echo 'export {}' > pkg/server/world.js
echo 'export {}' > pkg/server/index.js
echo admin > pkg/dist/admin.html
mkdir -p pkg/docs/creator-kit
echo '# Avatar' > pkg/docs/creator-kit/AVATAR.md
echo 'export {}' > pkg/scripts/owmap.mjs

sudo() {
  [[ $1 == -n && $2 != -v ]] || { echo "Interactive sudo or sudo -v is not allowed" >&2; return 1; }
  shift
  [[ ${DENY_SUDO:-0} != 1 ]] || return 1
  case $1 in
    useradd|systemd-analyze|chmod|chown) return 0 ;;
    systemctl)
      echo "$2" >> "$root/events"
      case $2 in
        is-active) grep -q running "$root/state" ;;
        stop) echo stopped > "$root/state" ;;
        enable|start|restart) mkdir -p "$root/maps"; echo running > "$root/state" ;;
      esac ;;
    install)
      if [[ $2 == -d ]]; then mkdir -p "${!#}"; else cp "$4" "$5"; fi ;;
    tar)
      [[ ${FAIL_BACKUP:-0} != 1 ]] || return 1
      tar -cf "$3" -C "$root" env service site maps ;;
    test|stat|find|mktemp|mv|cp) command "$@" ;;
    *) echo "Unexpected sudo $1" >&2; return 1 ;;
  esac
}
flock() { return 0; }
npm() { mkdir node_modules; }
curl() { grep -q running "$root/state" && echo '{"service":"ourworld-city","ok":true}'; }
export -f sudo flock npm curl
pack() {
  echo "$1" > pkg/dist/index.html
  tar -czf ourworld-ec2.tar.gz -C pkg .
  sha256sum ourworld-ec2.tar.gz > ourworld-ec2.tar.gz.sha256
}
pack v1
bash ow install
test -s app/scripts/owmap.mjs
echo player > maps/save
if bash ow install; then exit 1; fi
pack v2
if DENY_SUDO=1 bash ow update; then exit 1; fi
grep -q running state
grep -q v1 app/dist/index.html
echo bad >> ourworld-ec2.tar.gz
if bash ow update; then exit 1; fi
if grep -q stop events; then exit 1; fi
pack v2
if FAIL_BACKUP=1 bash ow update; then exit 1; fi
grep -q running state
grep -q v1 app/dist/index.html
bash ow update
grep -q v2 app/dist/index.html
id=$(bash ow list)
test -s "history/$id/backup.tar"
echo newer > maps/save
bash ow rollback "$id" <<< YES
grep -q v1 app/dist/index.html
grep -q newer maps/save
grep -q secret env
grep -q running state
echo 'ow lifecycle OK'

#!/usr/bin/env bash
# Dedicated runtime for OurWorld. Do not modify the system Node or DNF release.
set -euo pipefail
version=v24.24.0
prefix=/opt/ourworld-node24

check_runtime() {
  local bin="$1/bin"
  test "$("$bin/node" --version)" = "$version" || return 1
  "$bin/node" --input-type=module -e 'import {DatabaseSync} from "node:sqlite"; new DatabaseSync(":memory:").close()' || return 1
  "$bin/node" --version
  PATH="$bin:$PATH" "$bin/npm" --version
}

if [[ -e "$prefix" || -L "$prefix" ]]; then
  if [[ ! -L "$prefix" ]] && check_runtime "$prefix"; then
    echo "OurWorld Node already installed at $prefix"
    exit 0
  fi
  echo "Existing runtime at $prefix differs or is incomplete. Nothing overwritten." >&2
  exit 1
fi

# SHA-256 values from https://nodejs.org/dist/v24.24.0/SHASUMS256.txt
case "$(uname -m)" in
  x86_64) arch=x64; digest=dde10a3a9dc4b3a942ecd0aef322dd9ed3ad869eebe7988cfba8101efd6ea937 ;;
  aarch64) arch=arm64; digest=b6f6681e3560e4d61ffbcd6686e25640624276f4b6b28015647bbeee0fb9a5a8 ;;
  *) echo "Unsupported CPU: $(uname -m)" >&2; exit 1 ;;
esac

archive="node-$version-linux-$arch.tar.gz"
download=$(mktemp)
trap 'rm -f -- "$download"' EXIT
curl -fSL --proto '=https' --proto-redir '=https' --retry 3 --connect-timeout 15 \
  "https://nodejs.org/dist/$version/$archive" -o "$download"
printf '%s  %s\n' "$digest" "$download" | sha256sum --check -
stage=$(sudo mktemp -d /opt/.ourworld-node24.XXXXXXXX)
sudo install -o root -g root -m 0600 "$download" "$stage/$archive"
printf '%s  %s\n' "$digest" "$stage/$archive" | sudo sha256sum --check -
sudo tar -xzf "$stage/$archive" -C "$stage" --strip-components=1 --no-same-owner
sudo rm -f -- "$stage/$archive"
sudo chmod 0755 "$stage"
check_runtime "$stage"
sudo mv -Tn "$stage" "$prefix"
test ! -e "$stage" || { echo "Target already exists. Check $stage" >&2; exit 1; }
echo "Installed OurWorld Node at $prefix"

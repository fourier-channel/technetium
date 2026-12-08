#!/usr/bin/env bash
# parity: `send ROOM TEXT` prints the new event id; `redact ROOM EVENT` prints the HTTP code.
# Token never printed (set -a source, header from a process substitution).
set -euo pipefail
set -a; . "$HOME/.parity.env"; set +a
enc() { python3 -c "import urllib.parse,sys;print(urllib.parse.quote(sys.argv[1],safe=''))" "$1"; }
R=$(enc "$2")
HS=https://matrix.41chan.net/_matrix/client/v3/rooms/$R
if [ "$1" = send ]; then
  python3 -c 'import json,sys;print(json.dumps({"msgtype":"m.text","body":sys.argv[1]}))' "$3" |
  curl -s -A tc-desk-probe -X PUT -H 'Content-Type: application/json' \
    -H @<(printf 'Authorization: Bearer %s\n' "$PARITY_MATRIX_TOKEN") --data-binary @- \
    "$HS/send/m.room.message/tczero$(date +%s%N)" | python3 -c 'import json,sys;print(json.load(sys.stdin).get("event_id",""))'
elif [ "$1" = redact ]; then
  curl -s -o /dev/null -w '%{http_code}\n' -A tc-desk-probe -X PUT -H 'Content-Type: application/json' \
    -H @<(printf 'Authorization: Bearer %s\n' "$PARITY_MATRIX_TOKEN") --data '{"reason":"Zero mode probe message"}' \
    "$HS/redact/$(enc "$3")/tczeroredact$(date +%s%N)"
fi

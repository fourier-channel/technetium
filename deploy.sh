#!/usr/bin/env bash
# Deploy Technetium. A build is published to a PREVIEW first and promoted to
# production as the same bytes; nothing is rebuilt between the two.
#
#   ./deploy.sh             build the working tree, ship it to a new release dir,
#                           point 'preview' at it (build.tc.41chan.net). Production
#                           is untouched.
#   ./deploy.sh --promote [notes-file]
#                           give the preview's release a VERSION, point 'current'
#                           (tc.41chan.net) at it, and tag its commit; the release
#                           it replaces becomes 'previous'. A notes file, as for
#                           --announce, replaces the trailers in the announcement;
#                           it is read, and the announcement built, before any flip.
#   ./deploy.sh --rollback  swap 'current' and 'previous'. Run twice, it undoes
#                           itself. No new version: each release keeps its own.
#   ./deploy.sh --status    print where each link points and the release history.
#   ./deploy.sh --announce [notes-file]
#                           have Fourier-chan announce the LIVE version again (a
#                           promote does it by itself); a notes file, one note per
#                           line, replaces the commits' Release-note trailers.
#
# EVERY PROMOTE IS ANNOUNCED (operator, 2026-10-13): Fourier-chan says the
# version, the build and what is new in #botsbotsbots, through her own hub
# socket as her own user (fourier-guide), never through a token. "What is new"
# is the Release-note trailers of the commits since the last live build
# (tools/release/announcement.ts); a commit that changes what users see
# carries one. A failed announcement leaves the promote in place and says how
# to send it again.
#
# VERSIONS ARE CALVER, ASSIGNED AT PROMOTE (operator, 2026-10-10): the UTC date
# of the promote, YYYY.MM.DD, and YYYY.MM.DD.2, .3 for a second and third
# promote that day; the commit is tagged v<version> and pushed. A preview has no
# version -- it is not a release until it is promoted. Each release dir carries
# release.json {release, commit, version}, which the client reads to show its
# build in the beta notice (client/releaseInfo.ts): written with version null
# when published, rewritten with the version when promoted. A release built
# from an uncommitted tree (-dirty) cannot be promoted: no commit to tag.
#
# Every flip is atomic (a temp link renamed over the old one, never an unlink then
# a link), so no request ever finds the link missing. Every flip is appended to
# /srv/tc/history. Pruning keeps the newest KEEP releases plus whatever current,
# previous and preview point at, so a rollback target is never pruned.
#
# A PAGE ALREADY OPEN KEEPS WORKING ACROSS A FLIP (board post 3703). The site
# serves only the release a link points at, and a missing /assets/ file gets
# index.html back with a 200, so a page loaded before a flip could no longer
# load its lazy chunks (QuickQueue, the sound picker, rust-crypto): every
# chunk's hash changes when the entry's does. So each release lists its own
# assets in assets.own, and before a new release is linked, the own assets of
# every release still on disk are hard-linked into its assets/ (never over a
# file it has). A page stays whole for as long as its release is kept, i.e.
# through at least KEEP-1 later publishes; a page older than every kept
# release can still fail a lazy load.
#
# A promote is verified against the SERVED site, not the link: the asset name
# tc.41chan.net's index.html references must be the one in the promoted release,
# and its /release.json must carry the new version.
#
# Driven from vesper; reaches the origin via the 41chan-origin SSH alias. The
# remote half is one quoted heredoc fed to `bash -s` with positional arguments:
# nothing local is interpolated into the remote command line.
set -euo pipefail

REMOTE="41chan-origin"
REMOTE_BASE="/srv/tc"
# The box's source clone of this repo. Nothing else moves it, and coherence
# reads it against canon, so a promote that left it behind turned its row RED
# until someone pulled by hand. A promote fast-forwards it (source-ff below).
REMOTE_SRC="/opt/fourier/technetium"
PROD_URL="https://tc.41chan.net/"
KEEP=5

cd "$(dirname "$0")"

die() { echo "!! $*" >&2; exit 1; }

# The remote half. $1 the action, $2 the base dir, $3 a release, link or KEEP,
# $4 a version.
remote() {
  ssh "$REMOTE" bash -s -- "$@" <<'REMOTE_EOF'
set -euo pipefail
action="$1"; base="$2"; arg="${3:-}"; version="${4:-}"
cd "$base"
flip() { # flip <link> <target-dir>
  ln -sfn "$2" ".$1.tmp"
  mv -T ".$1.tmp" "$1"
  printf '%s %s %s\n' "$(date -u +%Y-%m-%dT%H:%M:%SZ)" "$1" "$(basename "$2")" >> history
}
target() { [ -L "$1" ] && basename "$(readlink "$1")" || echo "-"; }
case "$action" in
  target)
    target "$arg"; exit 0 ;;
  release-json)
    cat -- "releases/$arg/release.json" 2>/dev/null || true; exit 0 ;;
  stamp)
    [[ "$arg" =~ ^[0-9]{8}-[0-9]{6}-([0-9a-f]{7,40})$ ]] || { echo "refusing to version release '$arg': not <stamp>-<commit>" >&2; exit 1; }
    commit="${BASH_REMATCH[1]}"
    [[ "$version" =~ ^[0-9]{4}\.[0-9]{2}\.[0-9]{2}(\.[0-9]+)?$ ]] || { echo "refusing version '$version': not YYYY.MM.DD[.N]" >&2; exit 1; }
    [ -d "releases/$arg" ] || { echo "no release $arg" >&2; exit 1; }
    printf '{"release":"%s","commit":"%s","version":"%s"}\n' "$arg" "$commit" "$version" > "releases/$arg/.release.json.tmp"
    mv -T "releases/$arg/.release.json.tmp" "releases/$arg/release.json"
    exit 0 ;;
  carry)
    # Hard-link the own assets of every other kept release into release $arg,
    # then prove each one is there. A release from before assets.own existed
    # carried nothing, so all of its assets are its own.
    [ -d "releases/$arg/assets" ] || { echo "no release $arg with assets/" >&2; exit 1; }
    n=0; from=0
    for d in releases/*/; do
      r="$(basename "$d")"
      [ "$r" != "$arg" ] && [ -d "releases/$r/assets" ] || continue
      if [ -f "releases/$r/assets.own" ]; then list="$(cat -- "releases/$r/assets.own")"
      else list="$(ls -1 -- "releases/$r/assets")"; fi
      from=$((from + 1))
      while IFS= read -r f; do
        case "$f" in ''|*/*|.*) continue ;; esac
        [ -e "releases/$r/assets/$f" ] || continue
        [ -e "releases/$arg/assets/$f" ] && continue
        cp -l -- "releases/$r/assets/$f" "releases/$arg/assets/$f"
        n=$((n + 1))
      done <<< "$list"
      while IFS= read -r f; do
        case "$f" in ''|*/*|.*) continue ;; esac
        [ ! -e "releases/$r/assets/$f" ] || [ -e "releases/$arg/assets/$f" ] || { echo "carry: $f of $r is not in $arg" >&2; exit 1; }
      done <<< "$list"
    done
    echo "carried $n files from $from kept releases"
    exit 0 ;;
  preview)
    [ -d "releases/$arg" ] || { echo "no release $arg" >&2; exit 1; }
    flip preview "$base/releases/$arg" ;;
  promote)
    p="$(target preview)"; c="$(target current)"
    [ "$p" != "-" ] || { echo "nothing to promote: no preview link" >&2; exit 1; }
    [ "$p" != "$c" ] || { echo "preview already is production: $p" >&2; exit 1; }
    [ "$c" = "-" ] || flip previous "$base/releases/$c"
    flip current "$base/releases/$p" ;;
  rollback)
    p="$(target previous)"; c="$(target current)"
    [ "$p" != "-" ] && [ -d "releases/$p" ] || { echo "no previous release to roll back to" >&2; exit 1; }
    [ "$c" != "-" ] || { echo "no current release to roll back from" >&2; exit 1; }
    flip previous "$base/releases/$c"
    flip current "$base/releases/$p" ;;
  prune)
    keep="$(printf '%s\n' "$(target current)" "$(target previous)" "$(target preview)")"
    cd releases
    ls -1dt -- */ | sed 's#/$##' | tail -n +"$((arg + 1))" | while read -r r; do
      printf '%s\n' "$keep" | grep -qxF -- "$r" || rm -rf -- "$r"
    done ;;
  source-ff)
    # Here $base is the source clone and $arg the commit just promoted. Only a
    # fast-forward of a clean main to origin/main: anything else is refused, said
    # with its remedy, and the clone is left exactly as it was.
    [[ "$arg" =~ ^[0-9a-f]{7,40}$ ]] || { echo "refusing source-ff to '$arg': not a commit" >&2; exit 1; }
    [ "$(git rev-parse --abbrev-ref HEAD)" = main ] || { echo "$base is not on main; check it out by hand, then git pull --ff-only" >&2; exit 1; }
    [ -z "$(git status --porcelain --untracked-files=no)" ] || { echo "$base has local changes; nothing was moved. Inspect them (git -C $base status), then git pull --ff-only" >&2; exit 1; }
    before="$(git rev-parse --short HEAD)"
    git fetch -q origin main
    git merge-base --is-ancestor "$arg" origin/main || { echo "$arg is not on origin/main; nothing was moved. Push it, then git -C $base pull --ff-only" >&2; exit 1; }
    git merge -q --ff-only origin/main
    echo ">> source clone $base: $before -> $(git rev-parse --short HEAD) (origin/main)"
    exit 0 ;;
  status) ;;
  *) echo "unknown action $action" >&2; exit 2 ;;
esac
for l in current previous preview; do
  r="$(target "$l")"
  v="$(grep -o '"version":"[^"]*"' "releases/$r/release.json" 2>/dev/null | cut -d'"' -f4 || true)"
  printf '%-9s %s%s\n' "$l" "$r" "${v:+  (v$v)}"
done
echo "-- last flips"; tail -n 5 history 2>/dev/null || echo "(no history yet)"
REMOTE_EOF
}

# The asset name an index.html references -- the identity of a build.
asset_of() { grep -o 'assets/index-[A-Za-z0-9_-]*\.js' | head -n 1; }
# The version a release.json carries, or nothing.
version_of() { grep -o '"version":"[^"]*"' | cut -d'"' -f4 || true; }

# Fourier-chan says the release in #botsbotsbots: announce <version> <commit>
# <since-commit|-> [notes-file]. The text is built here, copied to the box,
# and handed to her socket by a script that reads it from a file -- nothing
# in it is ever part of a command line.
announce() {
  local msg remote_msg
  msg="$(mktemp)"
  node tools/release/announce.ts "$@" > "$msg" || { rm -f "$msg"; return 1; }
  echo ">> Fourier-chan, in #botsbotsbots:"
  sed 's/^/   | /' "$msg"
  remote_msg="/tmp/tc-announce-$1.txt"
  scp -q "$msg" "${REMOTE}:${remote_msg}" || { rm -f "$msg"; return 1; }
  rm -f "$msg"
  ssh "$REMOTE" bash -s -- "$remote_msg" <<'ANNOUNCE_EOF'
set -euo pipefail
trap 'rm -f "$1"' EXIT
chmod 644 "$1"
runuser -u fourier-guide -- python3 - "$1" <<'PY'
import sys
sys.path.insert(0, '/opt/fourier/hub')
from client import HubClient
ROOM = '!OYabPCKaQKwJzEJxUC:41chan.net'  # botsbotsbots
body = open(sys.argv[1], encoding='utf-8').read().rstrip('\n')
hub = HubClient('/run/fourier-hub/guide.sock')
try:
    sent = hub.say(ROOM, body)
    print('   sent:', sent.get('event_id', sent) if isinstance(sent, dict) else sent)
finally:
    hub.close()
PY
ANNOUNCE_EOF
}

# The commit a release was built from, or - when it has none to diff from.
commit_of() { case "$1" in -|*-dirty) echo - ;; *) echo "${1##*-}" ;; esac; }

# Warn, before anything is announced, about commits that touch src/ with no
# Release-note: the announcement is built from those trailers, and a promote only
# printed it after the flip, when a miss was already "tuning under the hood"
# (2ece881). A warning and never a refusal: tools/release/announcement.ts says why.
notes_check() {
  [ "$1" != "-" ] || return 0
  node tools/release/missing-notes.ts "$1" "$2" || echo ">> could not check for missing release notes ($1..$2); read the commits by hand" >&2
}

# The next free CalVer for today (UTC), from the tags origin holds.
next_version() {
  git fetch -q --tags origin
  local d n
  d="$(date -u +%Y.%m.%d)"
  n="$(git tag -l "v$d" "v$d.*" | wc -l)"
  if [ "$n" -eq 0 ]; then echo "$d"; else echo "$d.$((n + 1))"; fi
}

case "${1:-}" in
  "")
    HASH="$(git rev-parse --short HEAD)"
    if ! git diff --quiet || ! git diff --cached --quiet; then HASH="${HASH}-dirty"; fi
    RELEASE="$(date -u +%Y%m%d-%H%M%S)-${HASH}"

    echo ">> building (vite production)"
    npm run build
    printf '{"release":"%s","commit":"%s","version":null}\n' "$RELEASE" "$HASH" > dist/release.json
    (cd dist/assets && ls -1) > dist/assets.own

    echo ">> shipping dist/ -> ${REMOTE}:${REMOTE_BASE}/releases/${RELEASE}"
    ssh "$REMOTE" mkdir -p -- "${REMOTE_BASE}/releases/${RELEASE}"
    scp -q -r dist/. "${REMOTE}:${REMOTE_BASE}/releases/${RELEASE}/"

    carried="$(remote carry "$REMOTE_BASE" "$RELEASE")" || die "could not carry the kept releases' assets into $RELEASE, so a page already open would break on its next lazy load; nothing was flipped. Read the line above, fix it, run ./deploy.sh again."
    echo ">> keeping pages already open whole: $carried"
    echo ">> preview -> ${RELEASE}"
    remote preview "$REMOTE_BASE" "$RELEASE"
    remote prune "$REMOTE_BASE" "$KEEP" > /dev/null
    notes_check "$(commit_of "$(remote target "$REMOTE_BASE" current)")" HEAD
    echo ">> production untouched. Click through build.tc.41chan.net, then ./deploy.sh --promote"
    ;;
  --promote)
    P="$(remote target "$REMOTE_BASE" preview)"
    [ "$P" != "-" ] || die "nothing to promote: no preview. Run ./deploy.sh first."
    [ "$P" != "$(remote target "$REMOTE_BASE" current)" ] || die "the preview ($P) already is production. Run ./deploy.sh to publish a new one."
    case "$P" in *-dirty) die "preview $P was built from an uncommitted tree, so it has no commit to version. Commit, run ./deploy.sh, then --promote." ;; esac
    COMMIT="${P##*-}"
    SINCE="$(commit_of "$(remote target "$REMOTE_BASE" current)")"
    git rev-parse -q --verify "${COMMIT}^{commit}" > /dev/null || die "commit $COMMIT (from release $P) is not in this checkout. git fetch, then --promote."
    # The announcement is built once here, before anything is stamped or
    # flipped, so a missing or empty notes file, or a note naming an address,
    # stops the promote instead of leaving a live version with no post.
    NOTES="${2:-}"
    if [ -n "$NOTES" ]; then
      [ -f "$NOTES" ] || die "no notes file $NOTES. Nothing was promoted."
      grep -q '[^[:space:]]' "$NOTES" || die "notes file $NOTES holds no notes; leave it off to announce the commits' trailers. Nothing was promoted."
    fi
    node tools/release/announce.ts 0000.00.00 "$COMMIT" "$SINCE" ${NOTES:+"$NOTES"} > /dev/null || die "the announcement for $COMMIT cannot be built (see above). Nothing was promoted."
    VERSION="$(remote release-json "$REMOTE_BASE" "$P" | version_of)"
    NEW_TAG=0
    if [ -z "$VERSION" ]; then
      VERSION="$(next_version)"
      NEW_TAG=1
      remote stamp "$REMOTE_BASE" "$P" "$VERSION"
    fi
    notes_check "$SINCE" "$COMMIT"
    echo ">> promoting $P as v$VERSION"
    remote promote "$REMOTE_BASE"
    want="$(ssh "$REMOTE" cat -- "${REMOTE_BASE}/current/index.html" | asset_of)"
    served="$(curl -fsS "$PROD_URL" | asset_of || true)"
    [ -n "$want" ] && [ "$want" = "$served" ] || die "${PROD_URL} serves '${served}', the release holds '${want}'. 'current' already points at $P (v$VERSION, not yet tagged); ./deploy.sh --rollback returns to the previous release."
    served_v="$(curl -fsS "${PROD_URL}release.json" | version_of || true)"
    [ "$served_v" = "$VERSION" ] || die "${PROD_URL}release.json says '${served_v}', expected '${VERSION}'. 'current' already points at $P; find what serves the old file (Caddy, a cache), and once it serves v$VERSION, tag it by hand: git tag -a v$VERSION $COMMIT -m 'Technetium $VERSION (release $P)' && git push origin v$VERSION"
    echo ">> ${PROD_URL} serves ${served}, version ${served_v}"
    if [ "$NEW_TAG" = 1 ]; then
      git tag -a "v$VERSION" "$COMMIT" -m "Technetium $VERSION (release $P)"
      git push -q origin "v$VERSION" || die "production is v$VERSION but the tag did not push: git push origin v$VERSION"
      echo ">> tagged v$VERSION at $COMMIT and pushed"
    fi
    ANNOUNCED=1
    announce "$VERSION" "$COMMIT" "$SINCE" ${NOTES:+"$NOTES"} || ANNOUNCED=0
    # After the flip, whatever the announcement did: the clone tracks canon.
    SRC_OK=1
    remote source-ff "$REMOTE_SRC" "$COMMIT" || SRC_OK=0
    [ "$ANNOUNCED" = 1 ] || die "v$VERSION is live but Fourier-chan's announcement did not go out (see above). Send it again: ./deploy.sh --announce${NOTES:+ $NOTES}"
    [ "$SRC_OK" = 1 ] || die "v$VERSION is live and announced, but ${REMOTE_SRC} on ${REMOTE} did not fast-forward (the refusal above says why); coherence reads it RED until it does."
    ;;
  --announce)
    C="$(remote target "$REMOTE_BASE" current)"
    [ "$C" != "-" ] || die "nothing is live to announce."
    VERSION="$(remote release-json "$REMOTE_BASE" "$C" | version_of)"
    [ -n "$VERSION" ] || die "the live release $C has no version (it predates versioning); promote a new build instead."
    if [ -n "${2:-}" ]; then [ -f "$2" ] || die "no notes file $2"; fi
    announce "$VERSION" "$(commit_of "$C")" "$(commit_of "$(remote target "$REMOTE_BASE" previous)")" ${2:+"$2"} || die "the announcement did not go out (see above)."
    ;;
  --rollback)
    # The release rolled back to was published before the one now live, so it
    # never received that one's lazy chunks; carry them in first, or a page
    # opened on the live build breaks on its next lazy load after the flip.
    back="$(remote target "$REMOTE_BASE" previous)"
    [ "$back" != "-" ] || die "no previous release to roll back to; nothing was flipped."
    carried="$(remote carry "$REMOTE_BASE" "$back")" || die "could not carry the live release's assets into $back, so a page already open would break; nothing was flipped. Read the line above, fix it, run ./deploy.sh --rollback again."
    echo ">> keeping pages already open whole: $carried"
    remote rollback "$REMOTE_BASE"
    want="$(ssh "$REMOTE" cat -- "${REMOTE_BASE}/current/index.html" | asset_of)"
    served="$(curl -fsS "$PROD_URL" | asset_of || true)"
    [ -n "$want" ] && [ "$want" = "$served" ] || die "${PROD_URL} serves '${served}', the release holds '${want}'"
    echo ">> ${PROD_URL} serves ${served}"
    ;;
  --status)
    remote status "$REMOTE_BASE"
    ;;
  *)
    echo "usage: ./deploy.sh [--promote [notes-file] | --rollback | --status | --announce [notes-file]]" >&2
    exit 2
    ;;
esac

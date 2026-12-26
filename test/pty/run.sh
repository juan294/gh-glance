#!/bin/sh
# Capture a real run of index.mjs under a pty.
#
#   run.sh <cols> <rows> <outfile> [signal] [settle-seconds] [stdin-script] [args]
#
# `script(1)` is used rather than node-pty because a native dependency would
# contradict the no-build-step, no-framework stance in CONTRIBUTING.md. The cost
# is that the two platforms are mutually incompatible, so both forms live here:
# development is darwin (BSD), CI is ubuntu-latest (GNU util-linux).
#
# If `signal` is the literal string "none", the app is run in the FOREGROUND and
# is expected to quit itself -- that is the only way stdin stays an interactive
# tty, which the key handlers require (ink/build/components/App.js:126-127). With any
# other value the app is backgrounded and killed with that signal, which detaches
# stdin and leaves the app non-interactive. Both modes are wanted; they test
# different things.
set -u

COLS="${1:?usage: run.sh <cols> <rows> <outfile> [signal] [settle] [stdin-script]}"
ROWS="${2:?}"
OUT="${3:?}"
SIGNAL="${4:-TERM}"
SETTLE="${5:-4}"
STDIN_SCRIPT="${6:-}"
# Deliberately word-split where it is used below: this is a flag vector, not one
# argument. Callers pass simple flags only -- the argv the app receives is
# exactly what the routing tests assert on.
APP_ARGS="${7:-}"
CAPTURE_PID=""
STDIN_PID=""
PIPE_ROOT=""

valid_capture_pid() {
  case "$1" in ''|0*|*[!0-9]*) return 1 ;; esac
  [ "$1" -gt 1 ] 2>/dev/null && [ "$1" -ne "$$" ]
}

terminate_tree() {
  valid_capture_pid "$1" || return 0
  for child in $(pgrep -P "$1" 2>/dev/null); do
    terminate_tree "$child"
  done
  kill -TERM "$1" 2>/dev/null || true
}

cleanup_capture() {
  # A signal can arrive after the producer publishes its PID but before the
  # parent caches either pipeline root. Recover ownership before killing any
  # tree; the producer is a sibling of script, not its descendant.
  if ! valid_capture_pid "$STDIN_PID" && [ -n "$PIPE_ROOT" ] && [ -s "$PIPE_ROOT/producer.pid" ]; then
    IFS= read -r STDIN_PID < "$PIPE_ROOT/producer.pid" || true
  fi
  capture_roots="$CAPTURE_PID $STDIN_PID"
  if ! valid_capture_pid "$CAPTURE_PID"; then
    capture_roots="$capture_roots $(pgrep -P "$$" 2>/dev/null)"
  fi
  stopped_roots=""
  for root_pid in $capture_roots; do
    valid_capture_pid "$root_pid" || continue
    case " $stopped_roots " in *" $root_pid "*) continue ;; esac
    stopped_roots="$stopped_roots $root_pid"
    terminate_tree "$root_pid"
  done
  if [ -n "$PIPE_ROOT" ]; then
    rm -f "$PIPE_ROOT/producer.pid"
    rmdir "$PIPE_ROOT" 2>/dev/null || true
  fi
}

abort_capture() {
  # A signal handler that returns resumes the interrupted `wait` on BSD sh.
  # That kept the harness alive until a producer's long sleep ended even after
  # its children had been signalled. Exit after the scoped tree cleanup so the
  # caller regains control immediately.
  trap - EXIT HUP INT TERM
  cleanup_capture
  exit 143
}

trap cleanup_capture EXIT
trap abort_capture HUP INT TERM

HERE=$(CDPATH= cd -- "$(dirname -- "$0")" && pwd)
REPO=$(CDPATH= cd -- "$HERE/../.." && pwd)
APP_ENTRY="${GH_GLANCE_CAPTURE_ENTRY:-$REPO/index.mjs}"
LOG="${OUT}.calls"
: > "$LOG"

cd "$REPO" || exit 1
# The app normally starts from the checkout, which has a remote. A caller that
# needs the no-remote onboarding state names another working directory here;
# index.mjs is still the checkout's.
APP_CWD="${GH_GLANCE_CAPTURE_CWD:-$REPO}"

# GH_GLANCE_NO_ANIMATION removes the 100ms spinner, the single largest source of
# frame-to-frame variance (index.mjs:206).
# GH_GLANCE_ICONS=unicode keeps row icons in single-cell text and status glyphs
# in ordinary Unicode: the defaults include Nerd Font private-use codepoints,
# which make captures register as binary to grep (index.mjs:3879).
# CI and CONTINUOUS_INTEGRATION are BOTH unset because is-in-ci checks both
# (node_modules/is-in-ci/index.js:3-5), and ink in CI mode defers every write to
# unmount -- measured 992 bytes and zero synchronized-update pairs, versus 4,348
# bytes and three pairs interactively. Unsetting them makes the harness exercise
# the path real users get, including when it runs inside GitHub Actions.
if [ "${GH_GLANCE_CAPTURE_ANIMATION:-0}" = "1" ]; then
  ANIMATION_COMMAND="unset GH_GLANCE_NO_ANIMATION;"
else
  ANIMATION_COMMAND="export GH_GLANCE_NO_ANIMATION=1;"
fi
ICON_PROFILE="${GH_GLANCE_CAPTURE_ICONS:-unicode}"
# GH_GLANCE_UPDATES=off keeps every capture away from the npm registry, whoever
# calls this script. Only fixtures/update-io.mjs turns checks on again, inside
# the child, after it has replaced fetch.
ENV_PREFIX="export PATH=\"$HERE/fixtures:\$PATH\";
  export GH_GLANCE_FIXTURE_LOG=\"$LOG\";
  export GH_GLANCE_UPDATES=off;
  $ANIMATION_COMMAND
  export GH_GLANCE_ICONS=\"$ICON_PROFILE\";"

# A pty has no controlling terminal here, so it defaults to 0x0 -- exactly the
# input usableSize() guards (index.mjs:524-529). COLUMNS/LINES are ignored
# because Node reads TIOCGWINSZ, so stty is the only mechanism that works.
# The leading newline is load-bearing: ink's final frame ends without a
# trailing newline, so without it EXITCODE glues onto the last visible line
# instead of occupying its own. capture.mjs already strips that with an
# end-anchored regex, but GNU script(1) trails its own "Script done on..."
# banner after the marker, which breaks the anchor and only surfaced once a
# status bar right-aligned real content flush to the frame's edge, leaving no
# slack for the glued text to hide in. Guaranteeing the newline here makes the
# marker always land on its own line, on both platforms, regardless of how
# close to the edge the app's own content gets.
RESIZE_COMMAND=""
if [ -n "${GH_GLANCE_CAPTURE_RESIZE_COLS:-}" ]; then
  # Values are validated by capture.mjs; reject unsafe direct shell callers too.
  case "$GH_GLANCE_CAPTURE_RESIZE_COLS:$GH_GLANCE_CAPTURE_RESIZE_ROWS:$GH_GLANCE_CAPTURE_RESIZE_AFTER" in
    *[!0-9:]*|:*|*::*|*:) echo "invalid resize dimensions" >&2; exit 2 ;;
  esac
  RESIZE_COMMAND="(sleep $GH_GLANCE_CAPTURE_RESIZE_AFTER; stty cols $GH_GLANCE_CAPTURE_RESIZE_COLS rows $GH_GLANCE_CAPTURE_RESIZE_ROWS <&1) &"
fi
if [ "$SIGNAL" = "none" ]; then
  INNER="$ENV_PREFIX
    stty cols $COLS rows $ROWS;
    $RESIZE_COMMAND
    cd \"$APP_CWD\";
    env -u CI -u CONTINUOUS_INTEGRATION node \"$APP_ENTRY\" $APP_ARGS;
    printf '\nEXITCODE=%s\n' \"\$?\""
else
  INNER="$ENV_PREFIX
    stty cols $COLS rows $ROWS;
    $RESIZE_COMMAND
    cd \"$APP_CWD\";
    env -u CI -u CONTINUOUS_INTEGRATION node \"$APP_ENTRY\" $APP_ARGS &
    p=\$!;
    sleep $SETTLE;
    kill -$SIGNAL \$p 2>/dev/null;
    wait \$p;
    printf '\nEXITCODE=%s\n' \"\$?\""
fi

# Give the stdin producer and script process separate roots. A background shell
# pipeline exposes only its final PID through `$!`; when a capture timed out that
# left the producer (and any sleep feeding it) reparented under init. The first
# shell records its own PID before exec while retaining the pipe input that BSD
# script(1) requires.
if [ -n "$STDIN_SCRIPT" ]; then
  PIPE_ROOT=$(mktemp -d "${TMPDIR:-/tmp}/gh-glance-pty-pipe.XXXXXX") || exit 1
fi

# The exit code is echoed into the capture rather than read from script(1),
# because BSD propagates the child's status automatically while GNU only does so
# with -e. Reading it in-band is identical on both.
if script --version 2>/dev/null | grep -q util-linux; then
  # GNU: command is one shell string via -c, outfile is the last positional,
  # and -e is REQUIRED for exit propagation.
  GNU_FLUSH_FLAG=""
  if [ "${GH_GLANCE_CAPTURE_LIVE_FLUSH:-}" = "1" ]; then
    GNU_FLUSH_FLAG="-f"
  fi
  if [ -n "$STDIN_SCRIPT" ]; then
    GH_GLANCE_CAPTURE_OUT="$OUT" GH_GLANCE_CAPTURE_STDIN="$STDIN_SCRIPT" \
      GH_GLANCE_CAPTURE_PID_FILE="$PIPE_ROOT/producer.pid" \
      sh -c 'printf "%s\n" "$$" > "$GH_GLANCE_CAPTURE_PID_FILE"; exec sh -c "$GH_GLANCE_CAPTURE_STDIN"' | \
      script -q -e $GNU_FLUSH_FLAG -c "$INNER" "$OUT" >/dev/null 2>&1 &
  else
    script -q -e $GNU_FLUSH_FLAG -c "$INNER" "$OUT" </dev/null >/dev/null 2>&1 &
  fi
else
  # BSD: outfile is the FIRST positional and the command is an argv vector.
  # </dev/null is mandatory: with a socket stdin, script aborts with
  # "tcgetattr/ioctl: Operation not supported on socket" and leaves a zero-byte
  # file with rc=1 -- indistinguishable from "the app never rendered" unless the
  # caller checks, which is why capture.mjs treats an empty file as an error.
  BSD_FLUSH_FLAG=""
  if [ "${GH_GLANCE_CAPTURE_LIVE_FLUSH:-}" = "1" ]; then
    BSD_FLUSH_FLAG="-F"
  fi
  if [ -n "$STDIN_SCRIPT" ]; then
    GH_GLANCE_CAPTURE_OUT="$OUT" GH_GLANCE_CAPTURE_STDIN="$STDIN_SCRIPT" \
      GH_GLANCE_CAPTURE_PID_FILE="$PIPE_ROOT/producer.pid" \
      sh -c 'printf "%s\n" "$$" > "$GH_GLANCE_CAPTURE_PID_FILE"; exec sh -c "$GH_GLANCE_CAPTURE_STDIN"' | \
      script -q $BSD_FLUSH_FLAG "$OUT" /bin/sh -c "$INNER" >/dev/null 2>&1 &
  else
    script -q $BSD_FLUSH_FLAG "$OUT" /bin/sh -c "$INNER" </dev/null >/dev/null 2>&1 &
  fi
fi

# A test-only barrier makes the signal-before-registration race reproducible.
# Normal captures never enter this branch.
if [ -n "${GH_GLANCE_CAPTURE_TEST_REGISTRATION_GATE:-}" ]; then
  printf '%s\n' "$!" > "$GH_GLANCE_CAPTURE_TEST_REGISTRATION_GATE"
  registration_waits=0
  while [ ! -f "$GH_GLANCE_CAPTURE_TEST_REGISTRATION_GATE.continue" ]; do
    registration_waits=$((registration_waits + 1))
    if [ "$registration_waits" -ge 500 ]; then
      echo "run.sh: PID registration barrier timed out" >&2
      abort_capture
    fi
    sleep .01
  done
fi

CAPTURE_PID=$!
if [ -n "$STDIN_SCRIPT" ]; then
  while [ ! -s "$PIPE_ROOT/producer.pid" ] && kill -0 "$CAPTURE_PID" 2>/dev/null; do
    sleep .01
  done
  if [ -s "$PIPE_ROOT/producer.pid" ]; then
    IFS= read -r STDIN_PID < "$PIPE_ROOT/producer.pid" || true
  fi
fi
wait "$CAPTURE_PID"
CAPTURE_STATUS=$?
CAPTURE_PID=""
if [ -n "$STDIN_PID" ]; then
  terminate_tree "$STDIN_PID"
  wait "$STDIN_PID" 2>/dev/null || true
  STDIN_PID=""
fi
[ "$CAPTURE_STATUS" -eq 0 ] || exit "$CAPTURE_STATUS"

[ -s "$OUT" ] || { echo "run.sh: capture is empty ($OUT)" >&2; exit 1; }
exit 0

#!/usr/bin/env bash
set -euo pipefail

root="$(cd "$(dirname "$0")" && pwd)"
session=d2l-neu
target="=$session"
port="${PORT:-4003}"
url="http://127.0.0.1:$port"

running() { tmux has-session -t "$target" 2>/dev/null; }

run() {
    local server_pid tunnel_pid=""
    python3 "$root/serve.py" --port "$port" &
    server_pid=$!
    trap 'kill "$server_pid" ${tunnel_pid:+"$tunnel_pid"} 2>/dev/null || true; wait || true' EXIT
    trap 'exit 0' HUP INT TERM
    for ((i=0; i<50; i++)); do
        if curl -fsS --max-time 1 "$url/" >/dev/null 2>&1; then break; fi
        kill -0 "$server_pid" 2>/dev/null || exit 1
        sleep 0.2
    done
    curl -fsS --max-time 1 "$url/" >/dev/null
    tailscale serve "--tcp=$port" "tcp://127.0.0.1:$port" &
    tunnel_pid=$!
    while kill -0 "$server_pid" 2>/dev/null && kill -0 "$tunnel_pid" 2>/dev/null; do
        sleep 1
    done
    echo "Server or Tailscale stopped." >&2
    return 1
}

case "${1:-}" in
    start)
        if running; then echo "Session $session already exists."; exit 0; fi
        [[ "$port" =~ ^[1-9][0-9]{0,4}$ ]] && ((port <= 65535)) || { echo "Invalid PORT" >&2; exit 1; }
        [[ -f "$root/../_book/index.html" ]] || { echo "Run gmake html first." >&2; exit 1; }
        if lsof -nP -iTCP:"$port" -sTCP:LISTEN >/dev/null 2>&1; then echo "Port $port is already in use." >&2; exit 1; fi
        tailscale serve status --json | python3 -c '
import json, sys
port = sys.argv[1]
def in_use(config):
    return port in (config.get("TCP") or {}) or any(in_use(child) for child in (config.get("Foreground") or {}).values())
if in_use(json.load(sys.stdin)):
    sys.exit(f"Tailscale port {port} is already in use.")
' "$port"
        tmux new-session -d -s "$session" -n server -c "$root" env "PATH=$PATH" "PORT=$port" bash "$root/start.sh" run
        echo "Started $session on $url; use ./_personal_custom/start.sh status to check it."
        ;;
    stop) if running; then tmux kill-session -t "$target"; fi ;;
    status) if running; then tmux capture-pane -p -J -t "$target:server"; else echo "Server is stopped."; fi ;;
    attach) exec tmux attach-session -t "$target" ;;
    run) run ;;
    *) exec python3 "$root/serve.py" "$@" ;;
esac

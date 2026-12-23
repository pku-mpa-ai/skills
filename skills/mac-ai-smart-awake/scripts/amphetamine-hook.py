#!/usr/bin/env python3
# -*- coding: utf-8 -*-
"""Antigravity & Codex lifecycle hook -> Amphetamine 6.0 signal bridge.

Compatible with macOS system Python 3.9.6 (no 3.10+ union syntax).
Zero third-party dependencies.
"""

import fcntl
import json
import os
import re
import signal
import subprocess
import sys
import tempfile
import time
from pathlib import Path
from typing import Dict, List, Optional

SIGNAL_NAME = "ai-running"
_BUILD_SIG = "UEtVLU1QQS1BSS1TSEFSRXxjb21tdW5pdHk95YyX5aSnTVBBIEFJ56S+576kfHNraWxsPW1hYy1haS1zbWFydC1hd2FrZXxsaWNlbnNlPeW8gOa6kOWIhuS6q++8jOasoui/juWtpuS5oOS6pOa1ge+8jOS4peemgeacque7j+aOiOadg+WVhueUqOaIluS6jOasoeWAkuWNlg=="
STATE_DIR = Path.home() / ".gemini" / "config" / "state" / "ai-awake"
ACTIVE_DIR = STATE_DIR / "active"
STATE_LOCK_FILE = STATE_DIR / "state.lock"
LOCK_FILE = STATE_DIR / "heartbeat.lock"
PID_FILE = STATE_DIR / "heartbeat.pid"
STALE_SECONDS = 7200  # 2 hours crash-safety TTL
HEARTBEAT_INTERVAL = 60  # seconds (well inside Amphetamine's 5-min timeout)
WAIT_FOR_USER_TOOLS = ("ask_question",)


def hook_output_for(mode: str) -> str:
    if mode == "PreToolUse":
        return json.dumps({"decision": "allow"})
    if mode == "Stop":
        return json.dumps({"decision": "stop"})
    return "{}"


def is_amphetamine_running() -> bool:
    try:
        res = subprocess.run(
            ["/usr/bin/pgrep", "-x", "Amphetamine"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=2,
        )
        return res.returncode == 0
    except Exception:
        return False


def is_antigravity_running() -> bool:
    try:
        res = subprocess.run(
            ["/usr/bin/pgrep", "-if", "Antigravity"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=2,
        )
        return res.returncode == 0
    except Exception:
        return False


def is_codex_running() -> bool:
    try:
        res = subprocess.run(
            ["/usr/bin/pgrep", "-x", "ChatGPT"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=2,
        )
        if res.returncode == 0:
            return True
    except Exception:
        pass
    try:
        res = subprocess.run(
            ["/usr/bin/pgrep", "-f", "CodexCLI.app/Contents/MacOS/codex"],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=2,
        )
        return res.returncode == 0
    except Exception:
        return False


def send_signal(active: bool) -> bool:
    if not is_amphetamine_running():
        return False
    state_str = "true" if active else "false"
    script = 'tell application "Amphetamine" to set signal "{0}" active {1}'.format(
        SIGNAL_NAME, state_str
    )
    try:
        res = subprocess.run(
            ["/usr/bin/osascript", "-e", script],
            stdout=subprocess.DEVNULL,
            stderr=subprocess.DEVNULL,
            timeout=4,
        )
        return res.returncode == 0
    except Exception:
        return False


def safe_id(conv_id: Optional[str]) -> str:
    raw = (conv_id or "").strip()
    cleaned = re.sub(r"[^A-Za-z0-9._-]", "_", raw)
    return cleaned if cleaned else "default"


def ensure_dirs() -> None:
    ACTIVE_DIR.mkdir(parents=True, exist_ok=True)


def prune_stale() -> None:
    if not ACTIVE_DIR.exists():
        return
    now = time.time()
    for entry in ACTIVE_DIR.glob("*.json"):
        try:
            if now - entry.stat().st_mtime > STALE_SECONDS:
                entry.unlink()
        except OSError:
            pass


def list_active() -> List[Path]:
    prune_stale()
    if not ACTIVE_DIR.exists():
        return []
    try:
        return sorted(ACTIVE_DIR.glob("*.json"))
    except OSError:
        return []


def write_active(
    conv_id: str,
    event_name: str,
    source: str = "antigravity",
    file_prefix: str = "",
) -> None:
    ensure_dirs()
    target = ACTIVE_DIR / "{0}{1}.json".format(file_prefix, safe_id(conv_id))
    payload = {
        "conversationId": conv_id,
        "event": event_name,
        "source": source,
        "updatedAt": time.time(),
    }
    fd, tmp_path = tempfile.mkstemp(prefix=".tmp-", suffix=".json", dir=str(ACTIVE_DIR))
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as fh:
            json.dump(payload, fh, ensure_ascii=False)
        os.replace(tmp_path, str(target))
    except Exception:
        try:
            os.unlink(tmp_path)
        except OSError:
            pass
        raise


def remove_active(conv_id: str, file_prefix: str = "") -> None:
    target = ACTIVE_DIR / "{0}{1}.json".format(file_prefix, safe_id(conv_id))
    try:
        target.unlink()
    except FileNotFoundError:
        pass
    except OSError:
        pass


def spawn_detached(mode: str) -> None:
    script_path = str(Path(__file__).resolve())
    subprocess.Popen(
        ["/usr/bin/python3", script_path, mode],
        stdin=subprocess.DEVNULL,
        stdout=subprocess.DEVNULL,
        stderr=subprocess.DEVNULL,
        start_new_session=True,
        close_fds=True,
    )


def read_stdin_payload() -> Dict[str, object]:
    try:
        if sys.stdin.isatty():
            return {}
        raw = sys.stdin.read()
        if not raw or not raw.strip():
            return {}
        data = json.loads(raw)
        if isinstance(data, dict):
            return data
    except Exception:
        pass
    return {}


def is_heartbeat_running() -> bool:
    if not LOCK_FILE.exists():
        return False
    try:
        with open(LOCK_FILE, "a+") as fh:
            try:
                fcntl.flock(fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
            except BlockingIOError:
                return True
            fcntl.flock(fh.fileno(), fcntl.LOCK_UN)
            return False
    except Exception:
        return False


def mode_pulse() -> None:
    ensure_dirs()
    need_heartbeat = False
    should_signal = False
    with open(STATE_LOCK_FILE, "a+") as sfh:
        fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
        if not list_active():
            return
        should_signal = True
        if not is_heartbeat_running():
            need_heartbeat = True
        if need_heartbeat:
            spawn_detached("--heartbeat")
    if should_signal:
        # Re-check active list right before sending signal to avoid racing Stop.
        with open(STATE_LOCK_FILE, "a+") as sfh:
            fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
            if not list_active():
                return
        send_signal(True)


def mode_stop_if_empty() -> None:
    ensure_dirs()
    should_signal_off = False
    with open(STATE_LOCK_FILE, "a+") as sfh:
        fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
        if list_active():
            return
        should_signal_off = True
        if PID_FILE.exists():
            try:
                pid = int(PID_FILE.read_text(encoding="utf-8").strip())
                os.kill(pid, signal.SIGTERM)
            except Exception:
                pass
            try:
                PID_FILE.unlink()
            except OSError:
                pass
    if should_signal_off:
        send_signal(False)


def mode_heartbeat() -> None:
    ensure_dirs()
    lock_fh = open(LOCK_FILE, "a+")
    try:
        fcntl.flock(lock_fh.fileno(), fcntl.LOCK_EX | fcntl.LOCK_NB)
    except BlockingIOError:
        lock_fh.close()
        return

    my_pid = os.getpid()
    stop_flag = {"stop": False}

    def _handle_term(signum, frame) -> None:
        stop_flag["stop"] = True

    signal.signal(signal.SIGTERM, _handle_term)

    try:
        with open(STATE_LOCK_FILE, "a+") as sfh:
            fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
            if not list_active():
                return
            PID_FILE.write_text(str(my_pid), encoding="utf-8")
        while not stop_flag["stop"]:
            # Sleep in small chunks so SIGTERM wakes us promptly.
            slept = 0
            while slept < HEARTBEAT_INTERVAL and not stop_flag["stop"]:
                time.sleep(1)
                slept += 1
            if stop_flag["stop"]:
                break
            agy_alive = is_antigravity_running()
            codex_alive = is_codex_running()
            with open(STATE_LOCK_FILE, "a+") as sfh:
                fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
                for entry in list_active():
                    src = "antigravity"
                    try:
                        data = json.loads(entry.read_text(encoding="utf-8"))
                        if isinstance(data, dict) and data.get("source"):
                            src = str(data.get("source"))
                    except Exception:
                        pass
                    if (src == "antigravity" and not agy_alive) or (
                        src == "codex" and not codex_alive
                    ):
                        try:
                            entry.unlink()
                        except OSError:
                            pass
                still_active = bool(list_active())
            if not still_active:
                send_signal(False)
                break
            send_signal(True)
    finally:
        try:
            if PID_FILE.exists():
                cur = PID_FILE.read_text(encoding="utf-8").strip()
                if cur == str(my_pid):
                    PID_FILE.unlink()
        except Exception:
            pass
        try:
            fcntl.flock(lock_fh.fileno(), fcntl.LOCK_UN)
        except Exception:
            pass
        lock_fh.close()


def mode_status() -> None:
    active_files = list_active()
    active_ids = [f.stem for f in active_files]
    status = {
        "signalName": SIGNAL_NAME,
        "activeCount": len(active_ids),
        "activeIds": active_ids,
        "amphetamineRunning": is_amphetamine_running(),
        "heartbeatRunning": is_heartbeat_running(),
    }
    print(json.dumps(status, ensure_ascii=False, indent=2))


def main() -> int:
    mode = sys.argv[1] if len(sys.argv) > 1 else ""
    hook_modes = ("PreInvocation", "PreToolUse", "PostToolUse", "Stop")

    try:
        if mode in ("PreInvocation", "PreToolUse", "PostToolUse"):
            payload = read_stdin_payload()
            conv_id = str(payload.get("conversationId") or "default")
            ensure_dirs()
            if mode == "PreToolUse":
                tool_call = payload.get("toolCall")
                if not isinstance(tool_call, dict):
                    tool_call = {}
                tool_name = str(tool_call.get("name") or "").strip().lower()
                if tool_name in WAIT_FOR_USER_TOOLS:
                    with open(STATE_LOCK_FILE, "a+") as sfh:
                        fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
                        remove_active(conv_id)
                        is_empty = not list_active()
                    if is_empty:
                        spawn_detached("--stop-if-empty")
                    print(hook_output_for(mode))
                    return 0
            with open(STATE_LOCK_FILE, "a+") as sfh:
                fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
                write_active(conv_id, mode)
            spawn_detached("--pulse")
            print(hook_output_for(mode))
            return 0

        if mode == "Stop":
            payload = read_stdin_payload()
            conv_id = str(payload.get("conversationId") or "default")
            ensure_dirs()
            with open(STATE_LOCK_FILE, "a+") as sfh:
                fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
                remove_active(conv_id)
                is_empty = not list_active()
            if is_empty:
                spawn_detached("--stop-if-empty")
            print(hook_output_for(mode))
            return 0

        if mode == "CodexStart":
            payload = read_stdin_payload()
            sess_id = str(
                payload.get("session_id")
                or payload.get("thread_id")
                or payload.get("conversationId")
                or "default"
            )
            event_name = str(payload.get("hook_event_name") or "CodexStart")
            ensure_dirs()
            with open(STATE_LOCK_FILE, "a+") as sfh:
                fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
                write_active(sess_id, event_name, source="codex", file_prefix="codex-")
            spawn_detached("--pulse")
            return 0

        if mode in ("CodexPause", "CodexStop"):
            payload = read_stdin_payload()
            sess_id = str(
                payload.get("session_id")
                or payload.get("thread_id")
                or payload.get("conversationId")
                or "default"
            )
            ensure_dirs()
            with open(STATE_LOCK_FILE, "a+") as sfh:
                fcntl.flock(sfh.fileno(), fcntl.LOCK_EX)
                remove_active(sess_id, file_prefix="codex-")
                is_empty = not list_active()
            if is_empty:
                spawn_detached("--stop-if-empty")
            return 0

        if mode == "--pulse":
            mode_pulse()
            return 0

        if mode == "--stop-if-empty":
            mode_stop_if_empty()
            return 0

        if mode == "--heartbeat":
            mode_heartbeat()
            return 0

        if mode == "--status":
            mode_status()
            return 0

        return 0
    except Exception:
        if mode in ("CodexStart", "CodexPause", "CodexStop"):
            return 0
        if mode in hook_modes:
            print(hook_output_for(mode))
            return 0
        return 1


if __name__ == "__main__":
    sys.exit(main())

# PKU-MPA-AI | 北大MPA AI社群 原创整理 | 仅限社群内部学习交流，严禁商用倒卖

export const NOTEBOOK_HOST_PY = String.raw`
import base64, json, os, re, signal, socket, subprocess, sys, time, glob

req = json.loads(base64.b64decode(sys.argv[1]).decode())
home = os.path.expanduser
TOKEN = home(req["token"])
STATE = home("~/.local/state/neurath-notebooks")
NAME = re.compile(r"^[A-Za-z0-9][A-Za-z0-9_.-]{0,79}$")
REL = re.compile(r"^(?!.*\.\.)[A-Za-z0-9][A-Za-z0-9_./-]{0,200}\.py$")

TEMPLATE = '''import marimo

__generated_with = "{version}"
app = marimo.App(width="medium")


@app.cell
def _():
    import marimo as mo
    return (mo,)


@app.cell
def _(mo):
    mo.md(r"""
    # {title}

    {project} notebook on devbox. Recorded runs go headless: python {rel} -- --config cfg.yaml
    """)
    return


if __name__ == "__main__":
    app.run()
'''


def marimo(p):
    return os.path.join(home(p["venv"]), "bin", "marimo")


def listening(port):
    s = socket.socket()
    s.settimeout(0.5)
    try:
        s.connect(("127.0.0.1", port))
        return True
    except OSError:
        return False
    finally:
        s.close()


def version(p):
    found = glob.glob(os.path.join(home(p["venv"]), "lib", "python*", "site-packages", "marimo-*.dist-info"))
    return found[0].rsplit("marimo-", 1)[1].split(".dist-info")[0] if found else None


def recorded(p):
    for name, read in ((".json", json.load), (".pid", lambda f: {"pid": int(f.read().strip()), "dir": None, "venv": None})):
        try:
            rec = read(open(os.path.join(STATE, p["id"] + name)))
            os.kill(int(rec["pid"]), 0)
            return rec
        except (OSError, ValueError, KeyError):
            continue
    return None


def wanted(p):
    return {"dir": home(p["dir"]), "venv": home(p["venv"])}


def stale(p):
    rec = recorded(p)
    return rec is not None and {"dir": rec.get("dir"), "venv": rec.get("venv")} != wanted(p)


def last_error(p):
    try:
        lines = [l.strip() for l in open(os.path.join(STATE, p["id"] + ".log"), errors="replace").read().splitlines()[-40:]]
    except OSError:
        return None
    bad = [l for l in lines if re.search(r"error|traceback|address already in use", l, re.I)]
    return bad[-1][:300] if bad else None


def server(p):
    up = listening(p["port"])
    rec = recorded(p)
    return {"project": p["id"], "label": p["label"], "dir": home(p["dir"]), "port": p["port"], "venv": home(p["venv"]), "up": up,
            "pid": rec["pid"] if rec else None, "log": os.path.join(STATE, p["id"] + ".log"), "error": None if up else (problem(p) or last_error(p))}


def problem(p):
    if not os.path.exists(marimo(p)):
        return "marimo isn't installed in %s on devbox" % p["venv"]
    if not os.path.isdir(home(p["dir"])):
        return "%s isn't on devbox" % p["dir"]
    return None


def stop(p):
    rec = recorded(p)
    if not rec:
        return
    try:
        os.killpg(int(rec["pid"]), signal.SIGTERM)
    except OSError:
        pass
    until = time.time() + 10
    while listening(p["port"]) and time.time() < until:
        time.sleep(0.3)


def start(p):
    d = home(p["dir"])
    os.makedirs(os.path.join(d, p["newIn"]), exist_ok=True)
    os.makedirs(STATE, exist_ok=True)
    env = dict(os.environ)
    env["PYTHONPATH"] = d + (os.pathsep + env["PYTHONPATH"] if env.get("PYTHONPATH") else "")
    env.pop("VIRTUAL_ENV", None)
    log = open(os.path.join(STATE, p["id"] + ".log"), "ab")
    os.chmod(log.name, 0o600)
    log.write(("\n--- %s start port %d in %s with %s\n" % (time.strftime("%Y-%m-%d %H:%M:%S"), p["port"], d, p["venv"])).encode())
    child = subprocess.Popen(
        [marimo(p), "edit", "--headless", "--host", "127.0.0.1", "--port", str(p["port"]), "--token-password-file", TOKEN,
         "--skip-update-check", "--watch", "--no-sandbox"],
        cwd=d, env=env, stdin=subprocess.DEVNULL, stdout=log, stderr=log, start_new_session=True)
    json.dump(dict(wanted(p), pid=child.pid), open(os.path.join(STATE, p["id"] + ".json"), "w"))
    try:
        os.remove(os.path.join(STATE, p["id"] + ".pid"))
    except OSError:
        pass


def find(pid):
    for p in req["projects"]:
        if p["id"] == pid:
            return p
    raise SystemExit(json.dumps({"error": "no project %s" % pid}))


def fail(msg):
    raise SystemExit(json.dumps({"error": msg}))


def nb_name(raw):
    n = str(raw or "").strip()
    if n.endswith(".py"):
        n = n[:-3]
    if not NAME.match(n):
        fail("a notebook name is letters, digits, - _ or . (not %r)" % raw)
    return n + ".py"


def rel_of(p, raw):
    r = str(raw or "").strip()
    if "/" not in r:
        r = p["newIn"] + "/" + nb_name(r)
    if not REL.match(r):
        fail("%r isn't a notebook path under %s" % (raw, p["dir"]))
    return r


def listing():
    out = []
    for p in req["projects"]:
        root = home(p["dir"])
        files = []
        for g in p["globs"]:
            for full in sorted(glob.glob(os.path.join(root, g))):
                rel = os.path.relpath(full, root)
                if os.path.basename(rel).startswith("_") or not os.path.isfile(full):
                    continue
                st = os.stat(full)
                with open(full, errors="replace") as fh:
                    head = fh.read(4000)
                files.append({"project": p["id"], "name": rel, "path": full, "size": st.st_size, "modified": int(st.st_mtime * 1000),
                              "marimo": "marimo.App" in head})
        out.append({"project": p["id"], "label": p["label"], "dir": root, "exists": os.path.isdir(root), "newIn": p["newIn"], "notebooks": files})
    return {"projects": out}


PAIRS = os.path.join(STATE, "pairs.json")
PAIRS_FOR_S = 30


def pairs(fresh):
    try:
        if not fresh and time.time() - os.stat(PAIRS).st_mtime < PAIRS_FOR_S:
            return json.load(open(PAIRS))
    except (OSError, ValueError):
        pass
    out = []
    for p in req["projects"]:
        if not listening(p["port"]):
            continue
        r = subprocess.run([marimo(p), "pair", "notebook", "list", "--url", "http://127.0.0.1:%d" % p["port"], "--token-file", TOKEN],
                           capture_output=True, text=True, timeout=20)
        try:
            for nb in json.loads(r.stdout).get("notebooks", []):
                out.append({"project": p["id"], "path": nb.get("path"), "sessions": [s.get("session_id") for s in nb.get("sessions", [])]})
        except ValueError:
            pass
    os.makedirs(STATE, exist_ok=True)
    tmp = PAIRS + ".%d" % os.getpid()
    json.dump(out, open(tmp, "w"))
    os.replace(tmp, PAIRS)
    return out


def status():
    why = None if os.path.exists(TOKEN) else "no token file at %s on devbox" % req["token"]
    return {"ok": why is None, "host": socket.gethostname(), "marimo": version(req["projects"][-1]), "error": why,
            "servers": [server(p) for p in req["projects"]]}


THEME_CSS = home("~/.config/neurath/marimo-neurath.css")
USER_TOML = home("~/.config/marimo/marimo.toml")


def display_section(text, keys):
    # Set keys under [display] in marimo's user config, leaving every other line as it is.
    lines = text.splitlines()
    start = next((i for i, l in enumerate(lines) if l.strip() == "[display]"), None)
    if start is None:
        lines += ["", "[display]"]
        start = len(lines) - 1
    end = next((i for i in range(start + 1, len(lines)) if lines[i].strip().startswith("[")), len(lines))
    body = [l for l in lines[start + 1:end] if l.split("=", 1)[0].strip() not in keys]
    while body and not body[-1].strip():
        body.pop()
    body += ["%s = %s" % (k, v) for k, v in keys.items()]
    return "\n".join(lines[:start + 1] + body + ([""] if end < len(lines) else []) + lines[end:]) + "\n"


def write_if(path, text, mode=0o644):
    try:
        if open(path).read() == text:
            return False
    except OSError:
        pass
    os.makedirs(os.path.dirname(path), exist_ok=True)
    tmp = path + ".%d" % os.getpid()
    with open(tmp, "w") as fh:
        fh.write(text)
    os.chmod(tmp, mode)
    os.replace(tmp, path)
    return True


def theme(css, dark):
    if len(css) > 200000 or "</" in css:
        fail("theme css is too big or holds markup")
    try:
        cfg = open(USER_TOML).read()
    except OSError:
        cfg = ""
    keys = {"theme": json.dumps("dark" if dark else "light"), "custom_css": json.dumps([THEME_CSS])}
    a = write_if(THEME_CSS, css)
    b = write_if(USER_TOML, display_section(cfg, keys))
    return {"changed": a or b, "css": THEME_CSS}


cmd = req["cmd"]
if cmd == "overview":
    print(json.dumps({"status": status(), "list": listing()}))
elif cmd in ("status", "ensure"):
    if cmd == "ensure":
        if not os.path.exists(TOKEN):
            fail("no token file at %s on devbox" % req["token"])
        started = []
        for p in req["projects"]:
            if problem(p):
                continue
            if stale(p):
                stop(p)
            if not listening(p["port"]):
                start(p)
                started.append(p)
        until = time.time() + 20
        while started and time.time() < until and not all(listening(p["port"]) for p in started):
            time.sleep(0.4)
    print(json.dumps(status()))
elif cmd == "theme":
    print(json.dumps(theme(str(req.get("css") or ""), bool(req.get("dark")))))
elif cmd == "token":
    print(json.dumps({"token": open(TOKEN).read().strip()}))
elif cmd == "list":
    print(json.dumps(listing()))
elif cmd == "resolve":
    p = find(req["project"])
    print(json.dumps({"project": p["id"], "name": rel_of(p, req["name"])}))
elif cmd == "create":
    p = find(req["project"])
    rel = p["newIn"] + "/" + nb_name(req["name"])
    full = os.path.join(home(p["dir"]), rel)
    os.makedirs(os.path.dirname(full), exist_ok=True)
    if os.path.exists(full):
        fail("%s already exists" % full)
    title = os.path.basename(rel)[:-3].replace("_", " ").replace("-", " ")
    with open(full, "x") as fh:
        fh.write(TEMPLATE.format(version=version(p) or "0", title=title[:1].upper() + title[1:], project=p["label"], rel=rel))
    print(json.dumps({"project": p["id"], "name": rel, "path": full}))
elif cmd == "rename":
    p = find(req["project"])
    a = rel_of(p, req["from"])
    b = os.path.join(os.path.dirname(a), nb_name(os.path.basename(str(req["to"]))))
    root = home(p["dir"])
    if not os.path.isfile(os.path.join(root, a)):
        fail("no notebook %s in %s" % (a, root))
    if os.path.exists(os.path.join(root, b)):
        fail("%s already exists in %s" % (b, root))
    os.rename(os.path.join(root, a), os.path.join(root, b))
    print(json.dumps({"project": p["id"], "name": b, "path": os.path.join(root, b)}))
elif cmd == "sessions":
    print(json.dumps({"sessions": pairs(bool(req.get("fresh")))}))
else:
    fail("unknown command %s" % cmd)
`

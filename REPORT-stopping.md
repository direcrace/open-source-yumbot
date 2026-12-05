# Report: yb-2 stops shortly after start

Deployment: yb-2 (nodejs 24.22.2, entry `index.js`)
Plan: Free - pool 256 MB RAM / 25% CPU / 512 MB disk, 1 slot
Start command: `cd /home/container && if [ -f package.json ]; then npm install --no-fund --no-audit; fi && exec node ${STARTUP_FILE}`

## Correction to the first diagnosis

An earlier answer on this deployment blamed an out-of-memory kill. **That was wrong.**
The measured evidence does not support it:

- cgroup `memory.max` = 308,699,136 B (~294 MiB); `memory.current` = 131,842,048 B (~126 MiB)
- `memory.events`: `oom 0`, `oom_kill 0`, `high 0`, `max 0` - the OOM killer has never fired
- live sample during a run: 103 MB RAM used, limit 256 MB, CPU 2.6%
- disk: 195 MB used of 512 MB (38%), 318 MB free - not full

Peak usage sits well under the ceiling, and nothing has been killed for memory. Do not
spend time on memory tuning; it is not the fault.

## What is actually observed

The app is **not** crashing with an error. It boots completely and is healthy while it runs:

- 295 plugins loaded, WhatsApp auth OK, 578 group chats indexed, FFmpeg OK
- final line: `Yumbot_A-32 online · mode=public · lang=de`
- state at time of checking: `running`, `active`, bot connected

So the process is being stopped from outside, or exiting by design, rather than throwing.
No stack trace, no `unhandledRejection`, no `uncaughtException` appears in the console for
the stop. There is no in-app evidence in the log of what ends it.

## Confirmed bug found in the logs (separate issue)

```
[sub-session] respawn failed 4915565967360: unable to open database file
```

- Logged at `src/multi/sessionManager.js:526`, in `respawnSubSession()`
- Call chain: `createSocket()` -> `openSubAuth()` -> `useStandaloneAuthState(dbPath(number))`
  -> `openAuthDb()` in `src/database/authSqlite.js`
- Target file `sessions/4915565967360.db` **exists** (20,480 B), plus `sessions/instances.json`
- The failure is swallowed at the call site (`return null`), so the main bot keeps running and
  the sub-session for that number silently stays dead

This does not stop the main bot, but it is a real defect: `openAuthDb` is being handed a path
it cannot open even though the file is present. Likely suspects for the team to check:
the cwd-relative `sessions/` path being resolved differently from the app's working directory,
file permissions/ownership, or a path/number normalisation mismatch.

## Not a fault either

`https://o3j894yu2g.apps.bot-hosting.cloud/` returns 502. The bot's admin HTTP server binds
`127.0.0.1:26128` only, and this is a WhatsApp bot, not a website. A 502 on that URL is
expected and is not the cause of the stop.

## What would settle the remaining question

The console log is a rolling tail, so the earlier stop events have rolled off. To capture the
actual cause of a stop, watch for:

1. Whether the stop is preceded in the console by a control command (`.reboot`, `.logout`) or
   by the panel's Stop/Restart action - both exit cleanly and look identical to a crash.
2. Whether the panel shows the deployment flipping to `offline` on its own, or staying
   `running` while the bot is dead (that would point at the app, not the platform).

## Suggested next step for the team

Fix `openAuthDb` / `dbPath()` so the sub-session DB opens reliably (log the resolved absolute
path and the OS error on failure instead of swallowing it). That is a code change in
`src/multi/sessionManager.js` and `src/database/authSqlite.js`, and it is the only defect the
logs actually prove.

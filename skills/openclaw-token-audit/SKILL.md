---
name: openclaw-token-audit
description: Find out why an OpenClaw agent spends tokens or hits rate limits when nobody is talking to it, such as agent-turn cron jobs, heartbeats or bot messages routed to the model, and fix it. It runs a read-only audit script that reports idle model runs per day, top sessions and token totals. Use it when a user says the agent "burns tokens", "hits rate limits", or the bill is higher than expected.
version: 0.1.0
metadata:
  openclaw:
    emoji: "🔥"
    os: ["darwin", "linux"]
    requires:
      bins: ["node", "openclaw"]
    envVars:
      - name: OPENCLAW_BIN
        required: false
        description: Path to the openclaw CLI if it is not on PATH.
    homepage: https://github.com/acidyards/openclaw-token-audit
---

# OpenClaw token audit

Use this skill when the agent costs money or hits provider rate limits while it should be idle. Every agent run is at least one model call, so the job is to find runs that nobody asked for.

## 1. Run the audit (read-only)

```bash
node scripts/token_audit.mjs            # human-readable
node scripts/token_audit.mjs --json     # for further processing
node scripts/token_audit.mjs --days 1 --openclaw ~/.nvm/versions/node/v22.22.0/bin/openclaw
```

It changes nothing, and it prints only counts, job names and session keys. Session keys contain chat ids, so mask them before you paste the report anywhere public. The gateway must be running for the cron job list.

The report covers three things:

1. **Agent-turn cron jobs** and how many runs per day each one causes. A job every minute is 1,440 model calls a day. It also shows jobs with many consecutive errors, often rate limits that the job itself causes.
2. **Heartbeat.** The default is every 30 minutes, which is 48 runs a day per agent. The report also says whether `HEARTBEAT.md` is effectively empty.
3. **Activity.** Agent runs (trajectory files) in the last 24 hours and N days, a histogram by hour, the top session keys and token totals from `model.completed` events.

## 2. Read the findings

| Pattern | Usual cause | Fix |
|---|---|---|
| Runs spread evenly over every hour | Something on a timer: cron agent jobs or heartbeat | See below |
| One `telegram:group:…` or channel session dominates | A bot or channel posts there, and each post starts an agent turn | Claim the messages before the model with the [telegram-triggers](https://github.com/acidyards/openclaw-telegram-triggers) plugin and handle them with scripts |
| Cron job "watcher"/"runner"/"poller" every minute | An LLM is used as a scheduler | Replace it with launchd or systemd running a plain script, then disable the job |
| Job with dozens of consecutive errors | The provider rate-limits the job, and retries make it worse | Disable the job first, then investigate |
| No runs in the window | Idle spend is already zero | Nothing to do |

## 3. Fixes (ask the user before you change config)

```bash
# one job
openclaw cron edit <job-id> --disable
# every OpenClaw cron job at once (keeps the jobs for rollback, but disables ALL cron)
openclaw config set cron.enabled false --strict-json && openclaw gateway restart
# heartbeat off
openclaw config set agents.defaults.heartbeat.every "0m"
```

- `openclaw cron disable` can need operator scopes that a local CLI does not have. `config set cron.enabled false` always works from the machine.
- Older versions skip the heartbeat when `HEARTBEAT.md` contains only blank lines or headings. Newer versions turn heartbeats into Automations jobs during `openclaw doctor`. After an upgrade, check `openclaw cron list` for migrated heartbeat jobs.
- Deterministic work, such as polling a page, parsing a message or sending a report, belongs in a script that a system scheduler runs. Keep the model for decisions that really need it.

## 4. Verify

Run the audit again after a quiet hour. Then do a silence test: with no incoming messages, `runs_24h` should stop growing. For a one-hour check, record the `runs_24h` value, wait an hour and compare.

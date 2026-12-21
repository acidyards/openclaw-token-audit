# openclaw-token-audit

[Русская версия](README.ru.md)

**Why is my OpenClaw agent spending tokens or hitting rate limits when nobody talks to it?**

A read-only script that shows idle model runs per day and where they come from:

- **agent-turn cron jobs**: a job every minute means 1,440 model calls a day. The script also flags jobs with many consecutive errors, which is often a rate limit the job causes itself;
- **heartbeat**: 48 runs a day per agent by default. It also tells you whether `HEARTBEAT.md` is empty;
- **activity**: agent runs in the last 24 hours and N days, an hourly histogram, top sessions such as a Telegram group that sends every bot post to the model, and token totals.

```bash
node skills/openclaw-token-audit/scripts/token_audit.mjs
node skills/openclaw-token-audit/scripts/token_audit.mjs --json --days 1
```

Each finding comes with the fix: `openclaw cron edit <id> --disable`, `cron.enabled false`, `heartbeat.every "0m"`, or moving deterministic work to launchd or systemd scripts. For machine-generated chat messages, use the [telegram-triggers](https://github.com/acidyards/openclaw-telegram-triggers) plugin.

Real case behind it: two "watcher" and "runner" cron jobs ran an agent turn every minute, hit the provider's rate limit 41 times in a row, and blocked real requests behind that limit. Replacing them with a launchd script took idle spend to zero.

Node 22+, no dependencies, changes nothing. Agent instructions: [SKILL.md](skills/openclaw-token-audit/SKILL.md).

## More OpenClaw tools

- [openclaw-telegram-triggers](https://github.com/acidyards/openclaw-telegram-triggers): run scripts on Telegram channel messages and slash commands with zero LLM tokens
- [openclaw-browser-maintenance](https://github.com/acidyards/openclaw-browser-maintenance): scheduled, job-safe restart and cleanup of the OpenClaw browser
- [openclaw-risk-governor](https://github.com/acidyards/openclaw-risk-governor): daily and weekly loss limits and a kill switch for trading and betting agents
- [openclaw-token-audit](https://github.com/acidyards/openclaw-token-audit): find what makes an idle agent spend tokens
- [openclaw-mac-mini-server](https://github.com/acidyards/openclaw-mac-mini-server): health check for a Mac that runs OpenClaw 24/7

## License

[MIT-0](LICENSE)

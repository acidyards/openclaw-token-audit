#!/usr/bin/env node
// Read-only audit: where does an OpenClaw install spend model calls when nobody is talking to it?
//
// Checks
//   1. Scheduler: cron.enabled and every enabled job whose payload is an agent turn
//      (each run = at least one model call), with runs per day.
//   2. Heartbeat: configured cadence (default 30m = 48 model calls a day per agent)
//      and whether HEARTBEAT.md is effectively empty (older versions skip the run then).
//   3. Activity: trajectory files (one per agent run) written in the last 24 h and 7 d,
//      grouped by hour and by session key, plus token usage summed from model.completed.
//
// Usage: node token_audit.mjs [--days 7] [--json] [--openclaw <bin>] [--home ~/.openclaw] [--workspace <dir>]
// Nothing is changed. Prompts, messages and secrets are never printed: only counts,
// session keys (which contain chat ids) and job names.

import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { spawnSync } from "node:child_process";
import { pathToFileURL } from "node:url";

const expand = (p) => (p?.startsWith("~/") ? path.join(os.homedir(), p.slice(2)) : p);

function parseArgs(argv) {
  const args = { days: 7, json: false, openclaw: process.env.OPENCLAW_BIN || "openclaw", home: "~/.openclaw", workspace: null };
  for (let i = 0; i < argv.length; i += 1) {
    const k = argv[i];
    if (k === "--json") args.json = true;
    else if (k === "--days") args.days = Number(argv[++i]);
    else if (k === "--openclaw") args.openclaw = argv[++i];
    else if (k === "--home") args.home = argv[++i];
    else if (k === "--workspace") args.workspace = argv[++i];
    else throw new Error(`unknown argument ${k}`);
  }
  args.home = expand(args.home);
  args.workspace = expand(args.workspace ?? path.join(args.home, "workspace"));
  return args;
}

function cli(bin, args) {
  const r = spawnSync(bin, args, { encoding: "utf8", timeout: 60_000, maxBuffer: 32 * 1024 * 1024 });
  if (r.error || r.status !== 0) return { ok: false, error: String(r.stderr || r.error?.message || `exit ${r.status}`).trim().slice(0, 300) };
  const out = r.stdout.trim();
  const start = out.search(/[[{]/);
  try {
    return { ok: true, value: JSON.parse(start >= 0 ? out.slice(start) : out) };
  } catch {
    return { ok: true, value: out };
  }
}

// "every" ms, cron expressions (rough: counts minute/hour fields), or "at" one-shots.
export function runsPerDay(schedule) {
  if (!schedule || typeof schedule !== "object") return null;
  if (schedule.kind === "every" && Number(schedule.everyMs) > 0) return Math.round((86_400_000 / Number(schedule.everyMs)) * 10) / 10;
  if (schedule.kind === "at") return 0;
  const expr = schedule.expr ?? schedule.cron ?? schedule.expression;
  if (typeof expr === "string") {
    const [min, hour] = expr.trim().split(/\s+/);
    const count = (field, size) => {
      if (field === "*") return size;
      const step = field.match(/^\*\/(\d+)$/);
      if (step) return Math.ceil(size / Number(step[1]));
      return field.split(",").length;
    };
    return count(min, 60) * count(hour, 24);
  }
  return null;
}

export function heartbeatEveryMinutes(value) {
  if (value === undefined || value === null) return null;
  const m = String(value).trim().match(/^(\d+(?:\.\d+)?)\s*([smhd]?)$/);
  if (!m) return null;
  const n = Number(m[1]);
  return { s: n / 60, m: n, h: n * 60, d: n * 1440, "": n }[m[2]];
}

export function effectivelyEmpty(markdown) {
  return markdown
    .replace(/<!--[\s\S]*?-->/g, "")
    .split("\n")
    .every((line) => line.trim() === "" || /^#+\s/.test(line.trim()));
}

function* walk(dir, depth = 0) {
  let entries = [];
  try {
    entries = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return;
  }
  for (const e of entries) {
    const p = path.join(dir, e.name);
    if (e.isDirectory() && depth < 3) yield* walk(p, depth + 1);
    else if (e.isFile()) yield p;
  }
}

export function scanActivity(home, days, now = Date.now()) {
  const agentsDir = path.join(home, "agents");
  const since = now - days * 86_400_000;
  const result = { files_total: 0, runs_24h: 0, runs_window: 0, newest: null, by_hour: {}, by_session: {}, tokens: { input: 0, output: 0, cache_read: 0, runs_with_usage: 0 } };
  for (const file of walk(agentsDir)) {
    if (!file.endsWith(".trajectory.jsonl")) continue;
    result.files_total += 1;
    const st = fs.statSync(file);
    if (!result.newest || st.mtimeMs > Date.parse(result.newest)) result.newest = new Date(st.mtimeMs).toISOString();
    if (st.mtimeMs < since) continue;
    result.runs_window += 1;
    if (st.mtimeMs >= now - 86_400_000) result.runs_24h += 1;
    const hour = new Date(st.mtimeMs).toISOString().slice(0, 13);
    result.by_hour[hour] = (result.by_hour[hour] ?? 0) + 1;
    let sessionKey = null;
    if (st.size < 20 * 1024 * 1024) {
      for (const line of fs.readFileSync(file, "utf8").split("\n")) {
        if (!line) continue;
        let row;
        try {
          row = JSON.parse(line);
        } catch {
          continue;
        }
        sessionKey ??= row.sessionKey ?? row.session_key ?? row.data?.sessionKey ?? row.payload?.sessionKey ?? null;
        if (row.type === "model.completed") {
          const u = row.usage ?? row.data?.usage ?? row.payload?.usage ?? {};
          const n = (...keys) => keys.map((k) => Number(u[k])).find(Number.isFinite) ?? 0;
          result.tokens.input += n("input", "inputTokens", "input_tokens", "prompt_tokens");
          result.tokens.output += n("output", "outputTokens", "output_tokens", "completion_tokens");
          result.tokens.cache_read += n("cacheRead", "cache_read", "cachedInputTokens");
          result.tokens.runs_with_usage += 1;
        }
      }
    }
    const key = sessionKey ? String(sessionKey).replace(/:[0-9a-f-]{20,}$/i, ":<id>") : "(unknown)";
    result.by_session[key] = (result.by_session[key] ?? 0) + 1;
  }
  return result;
}

export async function audit(args) {
  const findings = [];
  const report = { generated_at: new Date().toISOString(), window_days: args.days, findings };

  const version = cli(args.openclaw, ["--version"]);
  report.openclaw_version = version.ok ? String(version.value).trim() : null;
  if (!version.ok) findings.push({ level: "error", what: "openclaw CLI not found", fix: "Pass --openclaw /absolute/path/to/openclaw" });

  // 1. Scheduler
  const cronEnabled = cli(args.openclaw, ["config", "get", "cron.enabled", "--json"]);
  // Unset means the default, which is enabled.
  report.cron_enabled = cronEnabled.ok ? cronEnabled.value !== false && cronEnabled.value !== "false" : true;
  report.cron_enabled_source = cronEnabled.ok ? "config" : "default";
  const jobs = cli(args.openclaw, ["cron", "list", "--json"]);
  if (!jobs.ok) findings.push({ level: "warn", what: `could not list cron jobs (${jobs.error}); is the gateway running?`, fix: "Start the gateway and run the audit again." });
  const list = Array.isArray(jobs.value) ? jobs.value : jobs.value?.jobs ?? [];
  report.agent_jobs = list
    .filter((j) => j.enabled !== false && (j.payload?.kind ?? j.kind) === "agentTurn")
    .map((j) => ({ name: j.name ?? j.id, schedule: j.schedule, runs_per_day: runsPerDay(j.schedule), session: j.sessionTarget ?? null, consecutive_errors: j.state?.consecutiveErrors ?? null }));
  const jobRuns = report.agent_jobs.reduce((a, j) => a + (j.runs_per_day ?? 0), 0);
  if (report.cron_enabled && jobRuns > 0) {
    findings.push({
      level: jobRuns >= 96 ? "high" : "medium",
      what: `${report.agent_jobs.length} enabled agent-turn cron job(s) ≈ ${jobRuns} model runs/day even when idle`,
      fix: "Move polling or deterministic work to launchd/systemd + scripts. Disable a job with `openclaw cron edit <id> --disable`, or all with `openclaw config set cron.enabled false --strict-json` (that turns off every OpenClaw cron).",
    });
  } else if (report.cron_enabled === false && report.agent_jobs.length) {
    findings.push({ level: "info", what: `cron is disabled globally; ${report.agent_jobs.length} agent job(s) would resume if it is re-enabled`, fix: "Remove or disable the jobs themselves before turning cron back on." });
  }
  for (const j of report.agent_jobs) {
    if ((j.consecutive_errors ?? 0) >= 5) findings.push({ level: "medium", what: `job ${j.name} has ${j.consecutive_errors} consecutive errors (often provider rate limits caused by the job itself)`, fix: "Check `openclaw cron runs --id <id>`." });
  }

  // 2. Heartbeat
  const hb = cli(args.openclaw, ["config", "get", "agents.defaults.heartbeat", "--json"]);
  const every = hb.ok && hb.value && typeof hb.value === "object" ? hb.value.every : null;
  const minutes = every == null ? 30 : heartbeatEveryMinutes(every);
  const hbFile = path.join(args.workspace, "HEARTBEAT.md");
  const hbExists = fs.existsSync(hbFile);
  const hbEmpty = hbExists ? effectivelyEmpty(fs.readFileSync(hbFile, "utf8")) : null;
  report.heartbeat = { every: every ?? "(default 30m)", runs_per_day: minutes ? Math.round(1440 / minutes) : 0, heartbeat_md: hbExists ? (hbEmpty ? "effectively empty" : "has content") : "missing" };
  if (minutes && minutes > 0) {
    if (hbExists && hbEmpty) {
      findings.push({ level: "info", what: `heartbeat every ${every ?? "30m (default)"} with an empty HEARTBEAT.md: versions up to mid-2026 skip these runs; newer versions migrate heartbeats to Automations jobs (check them after \`openclaw doctor\`)`, fix: "Set agents.defaults.heartbeat.every to \"0m\" if you do not use heartbeats." });
    } else {
      findings.push({ level: "medium", what: `heartbeat ≈ ${report.heartbeat.runs_per_day} model runs/day per agent (HEARTBEAT.md ${report.heartbeat.heartbeat_md})`, fix: "`openclaw config set agents.defaults.heartbeat.every \"0m\"` to disable, or a longer cadence plus lightContext: true." });
    }
  }

  // 3. Activity
  report.activity = scanActivity(args.home, args.days);
  const top = Object.entries(report.activity.by_session).sort((a, b) => b[1] - a[1]).slice(0, 10);
  report.activity.top_sessions = top.map(([key, runs]) => ({ key, runs }));
  delete report.activity.by_session;
  const busyHours = Object.values(report.activity.by_hour);
  const flatLine = busyHours.length >= 20 && Math.min(...busyHours) >= Math.max(...busyHours) * 0.6;
  if (flatLine) findings.push({ level: "high", what: "agent runs are spread evenly across almost every hour: something polls the agent on a timer", fix: "Compare top_sessions with cron jobs and heartbeat. Messages from bots or channels go straight to the agent unless a plugin claims them (see openclaw-telegram-triggers)." });
  for (const { key, runs } of report.activity.top_sessions) {
    if (/telegram:group|telegram:channel|discord:channel|slack:channel/.test(key) && runs >= 20 * args.days) {
      findings.push({ level: "medium", what: `${runs} agent runs from ${key} in ${args.days} d: every message in that chat starts a model call`, fix: "If the messages are machine-generated, claim them before the model with a before_dispatch plugin (openclaw-telegram-triggers) and process them with scripts." });
    }
  }
  if (report.activity.runs_window === 0) findings.push({ level: "ok", what: `no agent runs in the last ${args.days} d: idle spend is zero` });
  return report;
}

function printHuman(r) {
  const lines = [];
  lines.push(`OpenClaw token audit (${r.openclaw_version ?? "version unknown"}), window ${r.window_days} d`);
  lines.push(`cron.enabled: ${r.cron_enabled}; agent-turn jobs: ${r.agent_jobs.length}`);
  for (const j of r.agent_jobs) lines.push(`  - ${j.name}: ${j.runs_per_day ?? "?"} runs/day (${JSON.stringify(j.schedule)})`);
  lines.push(`heartbeat: ${r.heartbeat.every}, ~${r.heartbeat.runs_per_day}/day, HEARTBEAT.md ${r.heartbeat.heartbeat_md}`);
  const a = r.activity;
  lines.push(`agent runs: ${a.runs_24h} in 24 h, ${a.runs_window} in ${r.window_days} d (newest ${a.newest ?? "never"}, ${a.files_total} total)`);
  if (a.tokens.runs_with_usage) lines.push(`tokens in window: input ${a.tokens.input}, output ${a.tokens.output}, cache read ${a.tokens.cache_read}`);
  for (const s of a.top_sessions) lines.push(`  ${String(s.runs).padStart(5)}  ${s.key}`);
  lines.push("", "Findings:");
  for (const f of r.findings) lines.push(`  [${f.level}] ${f.what}${f.fix ? `\n         fix: ${f.fix}` : ""}`);
  console.log(lines.join("\n"));
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const report = await audit(args);
  if (args.json) console.log(JSON.stringify(report, null, 2));
  else printHuman(report);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) main().catch((e) => {
  console.error(e?.stack ?? String(e));
  process.exit(1);
});

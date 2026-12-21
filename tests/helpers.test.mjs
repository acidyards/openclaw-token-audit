import assert from "node:assert/strict";
import { mkdtemp, mkdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { test } from "node:test";
import { effectivelyEmpty, heartbeatEveryMinutes, runsPerDay, scanActivity } from "../skills/openclaw-token-audit/scripts/token_audit.mjs";

test("runsPerDay", () => {
  assert.equal(runsPerDay({ kind: "every", everyMs: 60_000 }), 1440);
  assert.equal(runsPerDay({ kind: "cron", expr: "0 7 * * *" }), 1);
  assert.equal(runsPerDay({ kind: "cron", expr: "*/15 * * * *" }), 96);
  assert.equal(runsPerDay({ kind: "at", at: "2026-12-24T10:00:00Z" }), 0);
});

test("heartbeat cadence and empty file", () => {
  assert.equal(heartbeatEveryMinutes("30m"), 30);
  assert.equal(heartbeatEveryMinutes("1h"), 60);
  assert.equal(heartbeatEveryMinutes("0m"), 0);
  assert.equal(effectivelyEmpty("# Heartbeat\n\n<!-- keep empty -->\n"), true);
  assert.equal(effectivelyEmpty("# Heartbeat\n- check inbox\n"), false);
});

test("scanActivity counts runs, sessions and tokens", async () => {
  const home = await mkdtemp(path.join(os.tmpdir(), "ta-"));
  const dir = path.join(home, "agents", "main", "sessions");
  await mkdir(dir, { recursive: true });
  const line = (o) => JSON.stringify(o) + "\n";
  await writeFile(path.join(dir, "a.trajectory.jsonl"), line({ type: "session.started", sessionKey: "agent:main:telegram:group:-1001" }) + line({ type: "model.completed", usage: { input: 100, output: 10 } }));
  await writeFile(path.join(dir, "b.trajectory.jsonl"), line({ type: "session.started", sessionKey: "agent:main:cron:job-1" }) + line({ type: "model.completed", usage: { inputTokens: 50, outputTokens: 5 } }));
  const r = scanActivity(home, 7);
  assert.equal(r.runs_24h, 2);
  assert.equal(r.tokens.input, 150);
  assert.equal(r.tokens.output, 15);
  assert.equal(r.by_session["agent:main:cron:job-1"], 1);
});

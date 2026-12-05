/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { writeFileSync } from 'fs';
import { parseArgs } from 'util';
import type { ElasticsearchClient, Logger } from '@kbn/core/server';
import type { ManagedRuleReader } from '../server/lib/rules/managed_rule_reader';
import { EngineRunner } from '../server/lib/engine/run_engine';
import type { SpaceRunLock } from '../server/lib/engine/space_run_lock';
import { DetectionStateClient } from '../server/lib/state/detection_state_client';
import { StrategyCatalog } from '../server/lib/strategies/strategy_catalog';
import { SymptomMetricsStrategy } from '../server/lib/strategies/symptom_metrics/symptom_metrics_strategy';
import { SYMPTOM_METRICS_SETTINGS as S } from '../server/lib/strategies/symptom_metrics/constants';
import { InMemoryActivityLog } from '../server/test_utils/in_memory_activity_log';
import { InMemorySavedObjectsRepository } from '../server/test_utils/in_memory_saved_objects_repository';
import { InMemorySignalStore } from '../server/test_utils/in_memory_signal_store';
import { loadReplay } from './poc_replay_rows';

const MINUTE = 60_000;
const HELP = `Usage: poc_engine_replay_symptom_metrics.js --definitions <file> --esql <source query> --url <es> --from <iso> --to <iso> --out <file> [--auth-env ENV]
Ticks start ${S.normal_minutes + 10} minutes after --from (history only before that).`;

const silentLogger = {
  debug: () => {},
  info: () => {},
  warn: () => {},
  error: () => {},
  trace: () => {},
  fatal: () => {},
  log: () => {},
  isLevelEnabled: () => false,
  get: () => silentLogger,
} as unknown as Logger;

const summarize = (values: number[]) => {
  const sorted = [...values].sort((a, b) => a - b);
  const at = (q: number) => sorted[Math.min(sorted.length - 1, Math.floor(q * sorted.length))] ?? 0;
  return { p50: at(0.5), p95: at(0.95), max: sorted[sorted.length - 1] ?? 0 };
};

const main = async () => {
  const { values } = parseArgs({
    options: {
      definitions: { type: 'string' },
      esql: { type: 'string' },
      url: { type: 'string' },
      from: { type: 'string' },
      to: { type: 'string' },
      out: { type: 'string' },
      'auth-env': { type: 'string' },
      help: { type: 'boolean' },
    },
  });
  if (
    values.help ||
    !values.definitions ||
    !values.esql ||
    !values.url ||
    !values.from ||
    !values.to ||
    !values.out
  ) {
    process.stdout.write(`${HELP}\n`);
    return;
  }
  const from = Date.parse(values.from);
  const to = Date.parse(values.to);
  const replay = await loadReplay({
    definitionsFile: values.definitions,
    esql: values.esql,
    url: values.url,
    authorization: process.env[values['auth-env'] ?? ''] ?? '',
    from,
    to,
  });
  const state = new DetectionStateClient(new InMemorySavedObjectsRepository().asRepository());
  const signals = new InMemorySignalStore();
  const activity = new InMemoryActivityLog();
  const lock: Pick<SpaceRunLock, 'run'> = {
    run: async ({ callback }) => ({ ran: true, result: await callback() }),
  };
  const catalog = new StrategyCatalog([new SymptomMetricsStrategy()]);
  const rules = {
    listManaged: async () =>
      replay.ruleIds.map((id) => ({
        id,
        name: id,
        enabled: true,
        created_at: new Date(from).toISOString(),
        tags: [],
      })),
    readRows: replay.readRows,
  } as unknown as ManagedRuleReader;
  const knowledge = { listQueries: async () => [], listFeatures: async () => replay.features };

  const outcomes: Record<string, number> = {};
  let ticks = 0;
  const tickMs: number[] = [];
  const signalsPerTick: number[] = [];
  const first = from + (S.normal_minutes + 10) * MINUTE;
  for (let now = first; now <= to; now += MINUTE) {
    const runner = new EngineRunner(
      { spaceId: 'default', runId: `replay-${now}`, scheduledMinute: now },
      { getUnavailableReason: async () => undefined },
      catalog,
      state,
      lock,
      signals,
      { list: async () => [replay.source] },
      {} as ElasticsearchClient,
      knowledge,
      rules,
      activity,
      { write: async () => {} },
      silentLogger,
      undefined
    );
    // On the first tick the engine would start at now; skipping the backlog keeps the replay minute by minute.
    const startedAt = performance.now();
    const writtenBefore = signals.written.length;
    const result = await runner.run({ now, skipBacklog: ticks === 0 });
    tickMs.push(performance.now() - startedAt);
    signalsPerTick.push(signals.written.length - writtenBefore);
    ticks += 1;
    const status = (result as { status?: string }).status ?? 'unknown';
    outcomes[status] = (outcomes[status] ?? 0) + 1;
  }
  const written = signals.written;
  const statusCounts: Record<string, number> = {};
  for (const signal of written) {
    const status = String(
      (signal as unknown as { status?: string }).status ??
        (signal as unknown as { data?: { status?: string } }).data?.status ??
        'unknown'
    );
    statusCounts[status] = (statusCounts[status] ?? 0) + 1;
  }
  const breached = written.filter((signal) => JSON.stringify(signal).includes('"breached"'));
  const sample = written.slice(0, 1);
  writeFileSync(
    values.out,
    JSON.stringify(
      {
        from: values.from,
        to: values.to,
        ticks,
        tick_outcomes: outcomes,
        // In-memory rows: tick time covers the engine, generator and judge, not the rule queries.
        tick_ms: summarize(tickMs),
        signals_per_tick: summarize(signalsPerTick),
        rules: replay.rulesCount,
        definitions: replay.definitionsCount,
        written: written.length,
        status_counts: statusCounts,
        breached,
      },
      null,
      1
    )
  );
  process.stdout.write(
    `ticks ${ticks}, written ${written.length}, breached ${breached.length}, outcomes ${JSON.stringify(outcomes)}\n`
  );
};

main().catch((error) => {
  process.stderr.write(`${error instanceof Error ? error.stack : String(error)}\n`);
  process.exitCode = 1;
});

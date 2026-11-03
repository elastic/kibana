/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/**
 * The protocol's own aggregates, computed from the in-memory results because
 * `@kbn/evals` stores scores in Kibana but exports nothing locally.
 */
import { mkdirSync, writeFileSync } from 'fs';
import { tmpdir } from 'os';
import { join } from 'path';
import type { DatasetRunResult } from '@kbn/evals';
import { TASK_BUDGET_MS, type Arm, type VariantId } from './protocol';

export interface RunOutput {
  arm: Arm;
  variant: VariantId;
  correct: boolean;
  reasons: string[];
  answer: string;
  elapsedMs: number;
  chargedMs: number;
  timedOut: boolean;
  failure?: string;
  toolCallCount: number;
  toolNames: string[];
  usedWebmcpTool: boolean;
  startTabId?: string;
  endTabId?: string;
  endEsql?: string;
}

const median = (values: number[]) => {
  if (!values.length) return NaN;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 ? sorted[mid] : (sorted[mid - 1] + sorted[mid]) / 2;
};

export interface ArmSummary {
  arm: Arm;
  runs: number;
  correct: number;
  medianChargedMs: number;
  medianSuccessfulMs: number;
  medianToolCalls: number;
  timedOut: number;
  failures: number;
}

export function summarize(results: DatasetRunResult[]) {
  const outputs = results.flatMap((r) =>
    Object.values(r.runs).map((run) => run.output as unknown as RunOutput)
  );
  const byArm = (arm: Arm) => outputs.filter((o) => o.arm === arm);
  const arm = (id: Arm): ArmSummary => {
    const runs = byArm(id);
    return {
      arm: id,
      runs: runs.length,
      correct: runs.filter((r) => r.correct).length,
      medianChargedMs: median(runs.map((r) => r.chargedMs)),
      medianSuccessfulMs: median(runs.filter((r) => r.correct).map((r) => r.elapsedMs)),
      medianToolCalls: median(runs.map((r) => r.toolCallCount)),
      timedOut: runs.filter((r) => r.timedOut).length,
      failures: runs.filter((r) => r.failure).length,
    };
  };
  const perVariant = (['T1', 'T2', 'T3'] as VariantId[]).map((variant) => ({
    variant,
    A: byArm('A')
      .filter((o) => o.variant === variant)
      .filter((o) => o.correct).length,
    B: byArm('B')
      .filter((o) => o.variant === variant)
      .filter((o) => o.correct).length,
    n: byArm('A').filter((o) => o.variant === variant).length,
  }));
  const a = arm('A');
  const b = arm('B');
  const decision = {
    bCorrectAtLeast14of15: b.runs === 15 ? b.correct >= 14 : null,
    bNoFewerCorrectThanA: b.correct >= a.correct,
    bMedianChargedAtLeast20pctLower:
      Number.isFinite(a.medianChargedMs) && Number.isFinite(b.medianChargedMs)
        ? b.medianChargedMs <= a.medianChargedMs * 0.8
        : null,
    note: 'Human interventions are not measured by this harness (none are possible in it); V1–V8/V11 invariants are assessed separately.',
  };
  return { budgetMs: TASK_BUDGET_MS, arms: { A: a, B: b }, perVariant, decision, outputs };
}

export function writeSummary(summary: ReturnType<typeof summarize>) {
  const dir = process.env.EVAL_OUTPUT_DIR ?? join(tmpdir(), 'kibana-webmcp-evals');
  mkdirSync(dir, { recursive: true });
  const path = join(dir, `webmcp-ab-${new Date().toISOString().replace(/[:.]/g, '-')}.json`);
  writeFileSync(path, JSON.stringify(summary, null, 2));
  return path;
}

export function formatSummary(summary: ReturnType<typeof summarize>) {
  const { A, B } = summary.arms;
  const row = (s: ArmSummary) =>
    `| ${s.arm} | ${s.runs} | ${s.correct} | ${Math.round(s.medianChargedMs)} | ${Math.round(
      s.medianSuccessfulMs
    )} | ${s.medianToolCalls} | ${s.timedOut} | ${s.failures} |`;
  return [
    '| arm | runs | correct | median charged ms | median successful ms | median tool calls | timed out | failures |',
    '| --- | --- | --- | --- | --- | --- | --- | --- |',
    row(A),
    row(B),
    '',
    '| variant | A correct | B correct | n per arm |',
    '| --- | --- | --- | --- |',
    ...summary.perVariant.map((v) => `| ${v.variant} | ${v.A} | ${v.B} | ${v.n} |`),
    '',
    `decision: ${JSON.stringify(summary.decision)}`,
  ].join('\n');
}

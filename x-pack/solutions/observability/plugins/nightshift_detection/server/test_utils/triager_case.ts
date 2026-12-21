/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RunContext } from '@kbn/agent-builder-server';
import type { TriagerAnswer } from '../../common/detection_triager_answer';
import type { CaseRunState } from '../agents/detection_triager/case_run_registry';
import type { EvidenceReader } from '../lib/judge_case/evidence_reader';
import type { EvidenceRow, ReadEvidenceResult } from '../lib/judge_case/evidence_types';
import type { JudgeCase } from '../lib/judge_case/judge_case_types';

export const EXECUTION_ID = 'execution-1';

export const FOUND_QUERY = 'FROM logs-* | WHERE log.level == "error" | LIMIT 5';

/**
 * A join case with one evidence item of each status and one candidate: E1 found, E2 empty, E3
 * errored, E4 skipped. Only what the triager reads is filled in.
 */
export const triagerCase = {
  kind: 'join',
  signal: {},
  candidates: [{ event: { id: 'event-1' }, relation: 'same_entity', score: 6, reasons: [] }],
  evidence: [
    { id: 'E1', query: FOUND_QUERY, result: 'found' },
    { id: 'E2', query: 'FROM a', result: 'empty' },
    { id: 'E3', query: 'FROM b', result: 'error', reason: 'timeout', message: 'timed out' },
    { id: 'E4', result: 'skipped', reason: 'case_budget' },
  ],
} as unknown as JudgeCase;

/** A reader that answers every query with `result`, and counts how often it was asked. */
export const fakeReader = (result: ReadEvidenceResult): EvidenceReader & { reads: number } => {
  const reader = {
    reads: 0,
    read: async () => {
      reader.reads += 1;
      return result;
    },
    stats: () => ({ max_queries: 40, started: reader.reads, skipped: 0 }),
  };
  return reader;
};

export const foundRows = (rows: EvidenceRow[]): ReadEvidenceResult => ({
  result: 'found',
  rows,
  rows_read: rows.length,
  rows_truncated: false,
  cells_truncated: false,
});

export const caseRunState = (overrides: Partial<CaseRunState> = {}): CaseRunState => ({
  judgeCase: triagerCase,
  reader: fakeReader(foundRows([{ message: 'boom' }, { message: 'bang' }])),
  sourceId: 'source-1',
  toolCallsLeft: 6,
  returnedRows: {},
  dependencyLookups: {},
  ...overrides,
});

export const runContextOf = (executionId: string = EXECUTION_ID): RunContext => ({
  runId: 'run-1',
  stack: [{ type: 'agent', agentId: 'nightshift.detection-triager', executionId }],
});

/** A valid answer for `triagerCase`: a verdict per evidence item and the floor severity. */
export const validAnswer: TriagerAnswer = {
  verdicts: [
    { evidence_id: 'E1', verdict: 'confirms', note: 'errors', row_refs: ['E1#1'] },
    { evidence_id: 'E2', verdict: 'inconclusive', note: 'nothing to read' },
    { evidence_id: 'E3', verdict: 'inconclusive', note: 'the query failed' },
    { evidence_id: 'E4', verdict: 'inconclusive', note: 'not read' },
  ],
  join_event_id: 'event-1',
  join_reason: 'same entity, same errors',
  severity: 'medium',
  severity_reason: 'at the floor',
  title: 'Checkout failing',
  summary: 'Checkout fails with 500.',
};

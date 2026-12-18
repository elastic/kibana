/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ChatEventType } from '@kbn/agent-builder-common';
import type { AttachmentStateManager } from '@kbn/agent-builder-server/attachments';
import { NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE } from '../../common/detection_case';
import type { TriagerAnswer } from '../../common/detection_triager_answer';
import type { DetectionCaseData } from '../lib/judge_case/detection_case_builder';
import type { EvidenceReader } from '../lib/judge_case/evidence_reader';
import type { ReadEvidenceResult } from '../lib/judge_case/evidence_types';
import type { JudgeCase } from '../lib/judge_case/judge_case_types';
import { DETECTION_READ_CASE_EVIDENCE_TOOL_ID } from '../tools/detection_read_case_evidence/tool';

const FOUND_QUERY = 'FROM logs-* | WHERE log.level == "error" | LIMIT 5';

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

/** `triagerCase` as its attachment holds it, with the rows of E1 read at build time. */
export const detectionCaseData = (
  overrides: Partial<DetectionCaseData> = {}
): DetectionCaseData => ({
  source_id: 'source-1',
  detection_id: 'detection-1',
  case: triagerCase,
  rows: { E1: [{ message: 'boom' }, { message: 'bang' }] },
  ...overrides,
});

/** A conversation's attachments holding `data` as its detection case; `null` is no attachment. */
export const attachmentsOf = (data: unknown): AttachmentStateManager => {
  const active =
    data === null ? [] : [{ id: 'case-1', type: NIGHTSHIFT_DETECTION_CASE_ATTACHMENT_TYPE }];
  return {
    getActive: () => active,
    get: (id: string) => (id === 'case-1' && data !== null ? { data: { data } } : undefined),
  } as unknown as AttachmentStateManager;
};

/** The call and result events of one tool call, as a run streams them. */
export const toolCallEvents = ({
  callId,
  toolId,
  params,
  data,
}: {
  callId: string;
  toolId: string;
  params: Record<string, unknown>;
  data: unknown;
}) => [
  { type: ChatEventType.toolCall, data: { tool_call_id: callId, tool_id: toolId, params } },
  {
    type: ChatEventType.toolResult,
    data: { tool_call_id: callId, tool_id: toolId, results: [{ type: 'other', data }] },
  },
];

/** `detection_read_case_evidence` returning the two rows of E1 that `detectionCaseData` holds. */
export const readE1Events = () =>
  toolCallEvents({
    callId: 'call-e1',
    toolId: DETECTION_READ_CASE_EVIDENCE_TOOL_ID,
    params: { evidence_id: 'E1' },
    data: {
      status: 'found',
      evidence_id: 'E1',
      rows: [
        { row_ref: 'E1#1', row: { message: 'boom' } },
        { row_ref: 'E1#2', row: { message: 'bang' } },
      ],
    },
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

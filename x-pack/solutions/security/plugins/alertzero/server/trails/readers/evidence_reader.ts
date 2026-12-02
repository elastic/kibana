/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { TRAIL_EVIDENCE_BOUNDS, TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import type { TrailNode, TrailNodeUnavailableReasonCode } from '@kbn/alertzero-common';
import type { WorkflowStepExecutionDto } from '@kbn/workflows';
import {
  ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
  SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import { CLASSIFY_ALERTS_STEP_ID } from './executions_reader';
import type { ExecutionReaderDeps } from './executions_reader';
import { cutText } from './cut_text';
import { isForbidden } from './error_status';

const RULE_STEP_ID = 'get_rule_metadata';
const PREVALENCE_STEP_ID = 'get_global_prevalence';
const NOISE_STEP_ID = 'set_noise_signal_values';
const CLOSE_HISTORY_STEP_ID = 'get_close_history';
const RELATED_STEP_ID = 'build_related_summary';
const HOST_ENTITY_STEP_ID = 'build_host_entity';
const USER_ENTITY_STEP_ID = 'build_user_entity';

/**
 * The steps of the alert analysis run that hold what the classifier was given. Each is a step name
 * in the managed YAML (nested ones included), so a test pins them to the YAML.
 */
export const EVIDENCE_STEP_IDS: readonly string[] = [
  RULE_STEP_ID,
  PREVALENCE_STEP_ID,
  NOISE_STEP_ID,
  CLOSE_HISTORY_STEP_ID,
  RELATED_STEP_ID,
  HOST_ENTITY_STEP_ID,
  USER_ENTITY_STEP_ID,
];

/**
 * Most step records one read returns. A run writes one record per alert for the related summary
 * (up to `TRAIL_EVIDENCE_BOUNDS.maxAlerts`), up to 50 host and 50 user entity records, four
 * single-record steps, and retry or fallback wrapper records on top of those: about 200 real
 * records, so 300 leaves room for the wrappers and still reads a bounded amount.
 */
const EVIDENCE_STEP_RECORDS = 300;

/** `startedAt` is read only to put the records in run order: the engine returns newest first. */
const EVIDENCE_SOURCE_INCLUDES = ['stepId', 'stepType', 'startedAt', 'output'];

/** The only step type whose records carry the outputs; retry and fallback wrappers have none. */
const DATA_SET_STEP_TYPE = 'data.set';

type EvidenceNodeDetails = Extract<TrailNode, { type: 'evidence' }>['details'];

/** The evidence a run recorded; the alerts, their count and `truncated` are added from the alerts. */
export type EvidenceDetails = Omit<EvidenceNodeDetails, 'alerts' | 'alertCount' | 'truncated'>;

export type EvidenceRecord =
  | {
      status: 'ok';
      details: EvidenceDetails;
      /** What the analysis found related to each alert, keyed by alert id. */
      related: Map<string, { count: number; summary?: string }>;
    }
  | { status: 'unavailable'; reason: TrailNodeUnavailableReasonCode };

const { maxValueLength, maxTopSources, maxCloseReasons, maxEntities } = TRAIL_EVIDENCE_BOUNDS;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** Text from a run is plain text: a long one is cut to the cap with a marker, otherwise it is left as it is. */
const toText = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? cutText(value, maxValueLength) : undefined;

/** A count is a non-negative safe integer, or a string of digits for one (the engine records some as strings). */
const toCount = (value: unknown): number | undefined => {
  const count = typeof value === 'string' && /^\d+$/.test(value) ? Number(value) : value;
  return typeof count === 'number' && Number.isSafeInteger(count) && count >= 0 ? count : undefined;
};

const parseRule = (output: Record<string, unknown>): EvidenceDetails['rule'] => {
  const { metadata } = output;
  if (!isRecord(metadata)) return undefined;
  const name = toText(metadata.rule_name);
  const severity = toText(metadata.severity);
  const type = toText(metadata.rule_type);
  const description = toText(metadata.rule_description);
  if (
    name === undefined &&
    severity === undefined &&
    type === undefined &&
    description === undefined
  ) {
    return undefined;
  }
  return {
    ...(name === undefined ? {} : { name }),
    ...(severity === undefined ? {} : { severity }),
    ...(type === undefined ? {} : { type }),
    ...(description === undefined ? {} : { description }),
  };
};

const parseTopSources = (value: unknown): Array<{ name: string; alerts: number }> => {
  if (!Array.isArray(value)) return [];
  const sources: Array<{ name: string; alerts: number }> = [];
  for (const source of value) {
    if (sources.length === maxTopSources) break;
    if (!isRecord(source)) continue;
    const name = toText(source.key);
    const alerts = toCount(source.doc_count);
    if (name !== undefined && alerts !== undefined) sources.push({ name, alerts });
  }
  return sources;
};

const parsePrevalence = (output: Record<string, unknown>): EvidenceDetails['prevalence'] => {
  const totalAlerts = toCount(output.total_alerts);
  const uniqueSources = toCount(output.unique_sources);
  const uniqueActors = toCount(output.unique_actors);
  if (totalAlerts === undefined || uniqueSources === undefined || uniqueActors === undefined) {
    return undefined;
  }
  return {
    totalAlerts,
    uniqueSources,
    uniqueActors,
    topSources: parseTopSources(output.top_sources),
  };
};

const parseNoise = (output: Record<string, unknown>): EvidenceDetails['noise'] => {
  const totalAlerts = toCount(output.noise_signal_total_alerts);
  const uniqueSources = toCount(output.noise_signal_unique_sources);
  const uniqueActors = toCount(output.noise_signal_unique_actors);
  if (totalAlerts === undefined || uniqueSources === undefined || uniqueActors === undefined) {
    return undefined;
  }
  return { totalAlerts, uniqueSources, uniqueActors };
};

/** Only string reasons are kept: the shape of a non-empty `close_reasons_summary` is not verified. */
const parseCloseReasons = (value: unknown): string[] => {
  if (!Array.isArray(value)) return [];
  const reasons: string[] = [];
  for (const reason of value) {
    if (reasons.length === maxCloseReasons) break;
    const text = toText(reason);
    if (text !== undefined) reasons.push(text);
  }
  return reasons;
};

const parseCloseHistory = (output: Record<string, unknown>): EvidenceDetails['closeHistory'] => {
  const totalClosed = toCount(output.total_closed_alerts);
  const falsePositives = toCount(output.false_positive_count);
  if (totalClosed === undefined || falsePositives === undefined) return undefined;
  const reasons = parseCloseReasons(output.close_reasons_summary);
  return { totalClosed, falsePositives, ...(reasons.length === 0 ? {} : { reasons }) };
};

const parseEntity = (
  output: Record<string, unknown>
): { id: string; name?: string; type?: string } | undefined => {
  const { current_entity: entity } = output;
  if (!isRecord(entity)) return undefined;
  const id = toText(entity.id);
  if (id === undefined) return undefined;
  const name = toText(entity.name);
  const type = toText(entity.type);
  return { id, ...(name === undefined ? {} : { name }), ...(type === undefined ? {} : { type }) };
};

const parseRelated = (
  output: Record<string, unknown>
): { id: string; count: number; summary?: string } | undefined => {
  const { related_summary: related } = output;
  if (!isRecord(related)) return undefined;
  const { id } = related;
  const count = toCount(related.count);
  if (typeof id !== 'string' || id.length === 0 || count === undefined) return undefined;
  const summary = toText(related.summary);
  return { id, count, ...(summary === undefined ? {} : { summary }) };
};

/** The records are in run order when every one carries a start time; otherwise they stay as read. */
const inRunOrder = (records: WorkflowStepExecutionDto[]): WorkflowStepExecutionDto[] => {
  const startedAt = (record: WorkflowStepExecutionDto): string | undefined =>
    typeof record.startedAt === 'string' ? record.startedAt : undefined;
  if (records.some((record) => startedAt(record) === undefined)) return records;
  return [...records].sort((a, b) => (startedAt(a) ?? '').localeCompare(startedAt(b) ?? ''));
};

/**
 * What the evidence steps of the run recorded. A step the run did not record, or whose output has
 * another shape than the verified one, leaves out only its own piece.
 */
const parseEvidence = (records: WorkflowStepExecutionDto[]): EvidenceRecord => {
  const outputsByStep = new Map<string, Array<Record<string, unknown>>>();
  for (const { stepId, stepType, output } of inRunOrder(records)) {
    if (stepType !== DATA_SET_STEP_TYPE || !isRecord(output)) continue;
    outputsByStep.set(stepId, [...(outputsByStep.get(stepId) ?? []), output]);
  }
  const outputsOf = (stepId: string): Array<Record<string, unknown>> =>
    outputsByStep.get(stepId) ?? [];

  /** The first output of the step that parses. */
  const parseFirst = <T>(
    stepId: string,
    parse: (output: Record<string, unknown>) => T | undefined
  ): T | undefined => {
    for (const output of outputsOf(stepId)) {
      const parsed = parse(output);
      if (parsed !== undefined) return parsed;
    }
    return undefined;
  };

  const entities: NonNullable<EvidenceDetails['entities']> = [];
  const seenEntityIds = new Set<string>();
  for (const stepId of [HOST_ENTITY_STEP_ID, USER_ENTITY_STEP_ID]) {
    for (const output of outputsOf(stepId)) {
      const entity = parseEntity(output);
      if (entity === undefined || seenEntityIds.has(entity.id)) continue;
      if (entities.length === maxEntities) break;
      seenEntityIds.add(entity.id);
      entities.push(entity);
    }
  }

  const related: Extract<EvidenceRecord, { status: 'ok' }>['related'] = new Map();
  for (const output of outputsOf(RELATED_STEP_ID)) {
    const parsed = parseRelated(output);
    if (parsed === undefined || related.has(parsed.id)) continue;
    const { id, ...summary } = parsed;
    related.set(id, summary);
  }

  const rule = parseFirst(RULE_STEP_ID, parseRule);
  const prevalence = parseFirst(PREVALENCE_STEP_ID, parsePrevalence);
  const noise = parseFirst(NOISE_STEP_ID, parseNoise);
  const closeHistory = parseFirst(CLOSE_HISTORY_STEP_ID, parseCloseHistory);

  const details: EvidenceDetails = {
    ...(rule === undefined ? {} : { rule }),
    ...(prevalence === undefined ? {} : { prevalence }),
    ...(noise === undefined ? {} : { noise }),
    ...(closeHistory === undefined ? {} : { closeHistory }),
    ...(entities.length === 0 ? {} : { entities }),
  };
  // Records came back but none held a usable piece (wrappers, or outputs of another shape): there is
  // nothing recorded to show, so the evidence is not found rather than an empty "completed" one.
  if (Object.keys(details).length === 0 && related.size === 0) {
    return { status: 'unavailable', reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceNotFound };
  }
  return { status: 'ok', details, related };
};

/**
 * The facts the classifier was given, read from the recorded steps of the classify run the batch
 * started, with the viewer's own privileges. Never throws: a run that was not recorded, has no
 * steps left, or cannot be read is `unavailable` with a reason code, and the trail still renders.
 */
export const readEvidence = async (
  batchExecutionId: string,
  { management, spaceId, request, logger }: ExecutionReaderDeps
): Promise<EvidenceRecord> => {
  let classifyExecutionId: string | undefined;
  let records: WorkflowStepExecutionDto[];
  try {
    classifyExecutionId = await management.getChildExecutionId(
      {
        workflowId: ALERTZERO_FLOOR_ALERT_TRIAGE_BATCH_WORKFLOW_ID,
        workflowExecutionId: batchExecutionId,
        stepId: CLASSIFY_ALERTS_STEP_ID,
      },
      spaceId,
      request
    );
    if (classifyExecutionId === undefined) {
      return { status: 'unavailable', reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceNotRecorded };
    }
    records = await management.getStepRecords(
      {
        workflowId: SECURITY_ALERT_ANALYSIS_WORKFLOW_ID,
        workflowExecutionId: classifyExecutionId,
        stepIds: [...EVIDENCE_STEP_IDS],
        sourceIncludes: EVIDENCE_SOURCE_INCLUDES,
        size: EVIDENCE_STEP_RECORDS,
      },
      spaceId,
      request
    );
  } catch (error) {
    logger.warn(
      isForbidden(error)
        ? `Trail: not allowed to read the evidence of batch ${batchExecutionId}: ${error}`
        : `Trail: could not read the evidence of batch ${batchExecutionId}: ${error}`
    );
    return { status: 'unavailable', reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceUnreadable };
  }

  if (records.length === 0) {
    return { status: 'unavailable', reason: TRAIL_NODE_UNAVAILABLE_REASONS.evidenceNotFound };
  }
  if (records.length >= EVIDENCE_STEP_RECORDS) {
    logger.warn(
      `Trail: the evidence read of batch ${batchExecutionId} reached its cap of ${EVIDENCE_STEP_RECORDS} records; the earliest steps may be missing`
    );
  }
  return parseEvidence(records);
};

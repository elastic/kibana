/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { platformCoreCasesTools, ToolResultType } from '@kbn/agent-builder-common';
import type { ToolingLog } from '@kbn/tooling-log';

interface RawToolStep {
  type?: string;
  tool_id?: string;
  params?: Record<string, unknown>;
  results?: Array<{ type?: string; data?: unknown }>;
}

/** One manage_attachments call that links alerts to a case, with the index of every alert it sent. */
export interface AlertAttachCall {
  indices: string[];
  /** Alert items the call sent without an index. */
  missingIndex: number;
  error?: string;
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;

const readIndex = (item: unknown): string | undefined => {
  if (!isRecord(item)) {
    return undefined;
  }
  if (typeof item.index === 'string') {
    return item.index;
  }
  return isRecord(item.metadata) && typeof item.metadata.index === 'string'
    ? item.metadata.index
    : undefined;
};

const ALERT_ATTACHMENT_TYPES = new Set(['alert', 'stack.alert']);

const getAlertItems = (params: Record<string, unknown> = {}): unknown[] => {
  if (params.mode === 'add_alerts' && Array.isArray(params.alerts)) {
    return params.alerts;
  }
  if (params.mode === 'add_attachments' && Array.isArray(params.attachments)) {
    return params.attachments.filter(
      (item) => isRecord(item) && ALERT_ATTACHMENT_TYPES.has(String(item.type))
    );
  }
  return [];
};

const getErrorMessage = (results: RawToolStep['results'] = []): string | undefined => {
  const error = results.find(({ type }) => type === ToolResultType.error);
  if (error === undefined) {
    return undefined;
  }
  return isRecord(error.data) && typeof error.data.message === 'string'
    ? error.data.message
    : 'unknown error';
};

/** The manage_attachments calls in a converse output that link at least one alert. */
export const getAlertAttachCalls = (output: unknown): AlertAttachCall[] => {
  const steps = isRecord(output) && Array.isArray(output.steps) ? output.steps : [];
  return (steps as RawToolStep[])
    .filter(
      (step) =>
        step?.type === 'tool_call' && step.tool_id === platformCoreCasesTools.manageAttachments
    )
    .map(({ params, results }) => ({ items: getAlertItems(params), results }))
    .filter(({ items }) => items.length > 0)
    .map(({ items, results }) => {
      const indices = items.flatMap((item) => readIndex(item) ?? []);
      return {
        indices,
        missingIndex: items.length - indices.length,
        error: getErrorMessage(results),
      };
    });
};

/** Same rule as the Cases server: these reach more than one index, so it rejects them. */
export const isIndexPattern = (index: string): boolean =>
  index.includes('*') || index.includes(',') || index === '_all';

/**
 * CODE evaluator: 1 when the agent linked the alert to a case, and every attach call it made
 * succeeded and named an exact index, not a pattern or no index at all. The Cases server rejects a pattern with
 * a 400, so a pattern call fails the run even when a later call succeeds.
 */
export const createAlertAttachEvaluator = (log: ToolingLog) => ({
  name: 'Alert attached to case (exact index, no error)',
  kind: 'CODE' as const,
  direction: 'maximize' as const,
  evaluate: async ({ output }: { output: unknown }) => {
    const calls = getAlertAttachCalls(output);
    const indices = calls.flatMap((call) => call.indices);
    const patternIndices = indices.filter(isIndexPattern);
    const errors = calls.flatMap(({ error }) => (error === undefined ? [] : [error]));
    const missingIndex = calls.reduce((total, call) => total + call.missingIndex, 0);
    log.info(
      `Alert attach calls: ${calls.length}, indices: [${indices.join(
        ', '
      )}], without index: ${missingIndex}, errors: [${errors.join(' | ')}]`
    );
    const passed =
      calls.length > 0 &&
      patternIndices.length === 0 &&
      missingIndex === 0 &&
      errors.length === 0;
    return {
      score: passed ? 1 : 0,
      metadata: { calls: calls.length, indices, patternIndices, missingIndex, errors },
    };
  },
});

/** CODE evaluator: how many alert attach calls the Cases server rejected. */
export const alertAttachErrorCount = {
  name: 'Alert attach errors',
  kind: 'CODE' as const,
  direction: 'minimize' as const,
  evaluate: async ({ output }: { output: unknown }) => ({
    score: getAlertAttachCalls(output).filter(({ error }) => error !== undefined).length,
  }),
};

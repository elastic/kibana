/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isToolCallEvent, isToolResultEvent } from '@kbn/agent-builder-common';
import { DETECTION_READ_CASE_EVIDENCE_TOOL_ID } from '../../tools/detection_read_case_evidence/tool';
import { LOOKUP_SERVICE_TOPOLOGY_TOOL_ID } from '../../tools/lookup_service_topology/tool';
import type { ReturnedRows } from './validate_answer';

type RunEvent = Parameters<typeof isToolCallEvent>[0];

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/** What the run's tools returned to the model, which validation checks the answer against. */
export interface ToolReads {
  returnedRows: ReturnedRows;
  /** `in_topology` per name `lookup_service_topology` was asked about; `null` when the map could not say. */
  dependencyLookups: Record<string, boolean | null>;
}

/**
 * Collects the tool reads of one run from its events: the rows `detection_read_case_evidence`
 * returned per evidence id, and what `lookup_service_topology` answered per name. The events are the run's own
 * record, so the answer is checked against what the model was shown.
 */
export const createToolReadCollector = (): {
  onEvent: (event: RunEvent) => void;
  reads: () => ToolReads;
} => {
  const lookedUpNames = new Map<string, string>();
  const returnedRows: Record<string, number> = {};
  // Keyed by names the model chose, so it has no prototype for `__proto__` to reach.
  const dependencyLookups: Record<string, boolean | null> = Object.create(null);

  const onEvent = (event: RunEvent) => {
    if (isToolCallEvent(event)) {
      const { tool_id: toolId, tool_call_id: callId, params } = event.data;
      if (toolId === LOOKUP_SERVICE_TOPOLOGY_TOOL_ID && typeof params.name === 'string') {
        lookedUpNames.set(callId, params.name.trim());
      }
      return;
    }
    if (!isToolResultEvent(event)) return;

    const { tool_id: toolId, tool_call_id: callId, results } = event.data;
    for (const { data } of results) {
      if (!isRecord(data)) continue;
      if (
        toolId === DETECTION_READ_CASE_EVIDENCE_TOOL_ID &&
        data.status === 'found' &&
        typeof data.evidence_id === 'string' &&
        Array.isArray(data.rows)
      ) {
        returnedRows[data.evidence_id] = data.rows.length;
      }
      const name = lookedUpNames.get(callId);
      if (toolId === LOOKUP_SERVICE_TOPOLOGY_TOOL_ID && data.status === 'read' && name) {
        dependencyLookups[name] = typeof data.in_topology === 'boolean' ? data.in_topology : null;
      }
    }
  };

  return {
    onEvent,
    reads: () => ({
      returnedRows: { ...returnedRows },
      dependencyLookups: { ...dependencyLookups },
    }),
  };
};

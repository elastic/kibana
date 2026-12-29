/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { VersionedAttachment } from '@kbn/agent-builder-common';
import type { ActionCatalogEntry, HuntUnlinkedMatchValidation } from '@kbn/alertzero-common';
import {
  ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID,
  ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID,
  ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID,
} from '@kbn/workflows/managed';
import type { HuntCoordinatorCoreResult } from '../hunt_coordinator';
import type { ProcessSelector } from '../packaging/types';

/** The model's words on every validation here. Only the card and the stored finding may hold them. */
export const MATCH_REASON_SENTINEL = 'reason-sentinel-5b2e9c';

/** Rows a model read in full: under the row limit, as a Suspected hit must be. */
export const VALIDATED_ROW_COUNT = 3;

export const suspectedAt = (
  severity: HuntUnlinkedMatchValidation['severity']
): HuntUnlinkedMatchValidation => ({
  outcome: 'suspected',
  severity,
  reason_code: 'attack',
  verdict: 'needs_more_work',
  reason: MATCH_REASON_SENTINEL,
});

/**
 * The hunt stores no reason with this outcome. The one here is what the tests look for to prove
 * that nothing reading the finding would show it.
 */
export const READ_AS_ROUTINE: HuntUnlinkedMatchValidation = {
  outcome: 'needs_review',
  severity: 'low',
  reason_code: 'read_as_routine',
  verdict: 'not_important',
  reason: MATCH_REASON_SENTINEL,
};

/** A match that needs review because no model answer settled it. */
export const uncheckedAs = (
  reasonCode: 'check_failed' | 'not_validated' | 'row_limit'
): HuntUnlinkedMatchValidation => ({
  outcome: 'needs_review',
  severity: 'low',
  reason_code: reasonCode,
});

const outcomeLabel = ({ outcome, severity }: HuntUnlinkedMatchValidation): string =>
  outcome === 'suspected' ? `Suspected hit, ${severity}` : 'Needs review';

/**
 * The run with a model's read on every match, each under the row limit. Each match's gap detail
 * names the outcome, so a surface that printed the detail would differ between outcomes.
 */
export const withValidatedMatches = (
  result: HuntCoordinatorCoreResult,
  validation: HuntUnlinkedMatchValidation
): HuntCoordinatorCoreResult => {
  if (!result.tier2) {
    return result;
  }
  const isMatch = (inconclusiveReason?: string) => inconclusiveReason === 'unlinked_to_report';
  return {
    ...result,
    tier2: {
      ...result.tier2,
      behaviors: result.tier2.behaviors.map((behavior) =>
        behavior.execution && isMatch(behavior.execution.inconclusive_reason)
          ? {
              ...behavior,
              execution: {
                ...behavior.execution,
                row_count: VALIDATED_ROW_COUNT,
                row_limit_reached: false,
              },
              unlinked_match: { ...behavior.unlinked_match, validation },
            }
          : behavior
      ),
      incomplete: (result.tier2.incomplete ?? []).map((gap) =>
        isMatch(gap.reason)
          ? {
              ...gap,
              detail: `${outcomeLabel(validation)}: the query for ${gap.technique_id} matched ${VALIDATED_ROW_COUNT} rows.`,
            }
          : gap
      ),
    },
  };
};

/** The host the confirmed technique's rows are on, and the event that puts it there. */
export const CONFIRMED_HOST = 'linked-host-1';
export const CONFIRMED_EVENT = 'linked-evt-1';

export const confirmedProcess: ProcessSelector = {
  processKey: 'proc-1',
  processName: 'payload-runner',
  entityId: 'entity-1',
  hostName: CONFIRMED_HOST,
  iocMatched: true,
};

export const enrolled = async () => ({
  enrolled: true as const,
  agentId: 'agent-1',
  capabilities: ['isolation'],
  capabilitiesSource: 'reported' as const,
});

const catalogEntry = (workflowId: string, parameters: boolean): ActionCatalogEntry => ({
  workflowId,
  approvalPolicy: 'autonomy-dependent',
  name: workflowId,
  category: 'respond',
  inputSchema: {
    type: 'object',
    properties: {
      endpoint_ids: { type: 'array', items: { type: 'string' } },
      ...(parameters ? { parameters: { type: 'object' } } : {}),
    },
    required: parameters ? ['endpoint_ids', 'parameters'] : ['endpoint_ids'],
  },
});
export const DEFEND_CATALOG = [
  catalogEntry(ALERTZERO_ACTION_ISOLATE_HOST_WORKFLOW_ID, false),
  catalogEntry(ALERTZERO_ACTION_KILL_PROCESS_WORKFLOW_ID, true),
  catalogEntry(ALERTZERO_ACTION_SUSPEND_PROCESS_WORKFLOW_ID, true),
];
export const DEFEND_IDS = DEFEND_CATALOG.map(({ workflowId }) => workflowId);

/** The finding attachment with its severity overridden on every version. */
export const withSeverity =
  (severity: 'medium' | 'critical') =>
  (attachment: VersionedAttachment): VersionedAttachment => ({
    ...attachment,
    versions: attachment.versions.map((version) => ({
      ...version,
      data: { ...(version.data as object), severity },
    })),
  });

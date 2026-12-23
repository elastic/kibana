/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { EventTypeOpts, RootSchema, SchemaObject } from '@kbn/core/server';

const TELEMETRY_PREFIX = 'context_engine';

export const CONTEXT_ENGINE_EVENT_TYPES = {
  KiCreate: `${TELEMETRY_PREFIX}_ki_create`,
  KiUpdate: `${TELEMETRY_PREFIX}_ki_update`,
  KiDelete: `${TELEMETRY_PREFIX}_ki_delete`,
  KiRestore: `${TELEMETRY_PREFIX}_ki_restore`,
  KiVerification: `${TELEMETRY_PREFIX}_ki_verification`,
  Remember: `${TELEMETRY_PREFIX}_remember`,
  SaveEvent: `${TELEMETRY_PREFIX}_save_event`,
  Forget: `${TELEMETRY_PREFIX}_forget`,
  ListMemories: `${TELEMETRY_PREFIX}_list_memories`,
  AiIndexExport: `${TELEMETRY_PREFIX}_ai_index_export`,
  Recall: `${TELEMETRY_PREFIX}_recall`,
} as const;

export type ContextEngineOutcome = 'success' | 'failure' | 'aborted';

export interface ReportKiWriteEventParams {
  ai_index_id: string;
  managed?: boolean;
  outcome: ContextEngineOutcome;
  error_type?: string;
}

const kiWriteEventSchema: RootSchema<ReportKiWriteEventParams> = {
  ai_index_id: {
    type: 'keyword',
    _meta: {
      description: 'The id of the AI index the KI write targets.',
      optional: false,
    },
  },
  managed: {
    type: 'boolean',
    _meta: {
      description:
        'Whether the AI index is managed (registered from code). Absent when unknown, e.g. on most failures.',
      optional: true,
    },
  },
  outcome: {
    type: 'keyword',
    _meta: {
      description:
        'The write outcome: "success", "failure", or "aborted" when the run was cancelled.',
      optional: false,
    },
  },
  error_type: {
    type: 'keyword',
    _meta: {
      description:
        'Error type on failure: the error class name or workflow ExecutionError type; "unknown" otherwise.',
      optional: true,
    },
  },
};

const KI_CREATE_EVENT: EventTypeOpts<ReportKiWriteEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.KiCreate,
  schema: kiWriteEventSchema,
};

const KI_UPDATE_EVENT: EventTypeOpts<ReportKiWriteEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.KiUpdate,
  schema: kiWriteEventSchema,
};

const KI_DELETE_EVENT: EventTypeOpts<ReportKiWriteEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.KiDelete,
  schema: kiWriteEventSchema,
};

const KI_RESTORE_EVENT: EventTypeOpts<ReportKiWriteEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.KiRestore,
  schema: kiWriteEventSchema,
};

export interface ReportKiVerificationEventParams {
  outcome: ContextEngineOutcome;
  passed?: boolean;
  verifiers_run?: number;
  failed_verifier_ids?: string[];
  failed_workflow_verifier_count?: number;
  workflow_id?: string;
  ai_index_id?: string;
  error_type?: string;
}

const kiVerificationEventSchema: RootSchema<ReportKiVerificationEventParams> = {
  outcome: {
    type: 'keyword',
    _meta: {
      description:
        'The run outcome: "success", "failure", or "aborted" when the run was cancelled.',
      optional: false,
    },
  },
  passed: {
    type: 'boolean',
    _meta: {
      description: 'Whether every applicable verifier passed. Present when the run completed.',
      optional: true,
    },
  },
  verifiers_run: {
    type: 'long',
    _meta: {
      description:
        'Number of verifiers that ran; 0 means the KI had nothing to verify. Present when the run completed.',
      optional: true,
    },
  },
  error_type: {
    type: 'keyword',
    _meta: {
      description:
        'Error type on failure: the error class name or workflow ExecutionError type; "unknown" otherwise.',
      optional: true,
    },
  },
  failed_verifier_ids: {
    type: 'array',
    items: {
      type: 'keyword',
      _meta: {
        description: 'Verifier id: built-in ids verbatim; custom verifiers as "workflow:<id>".',
      },
    },
    _meta: {
      description:
        'Distinct failing verifier ids. Present only when a completed run failed verification.',
      optional: true,
    },
  },
  failed_workflow_verifier_count: {
    type: 'long',
    _meta: {
      description:
        'Number of custom verifier workflows that failed. Present when at least one failed.',
      optional: true,
    },
  },
  workflow_id: {
    type: 'keyword',
    _meta: {
      description: 'The id of the workflow that ran this verification.',
      optional: true,
    },
  },
  ai_index_id: {
    type: 'keyword',
    _meta: {
      description: 'The AI index the KI belongs to, when provided by the caller.',
      optional: true,
    },
  },
};

const KI_VERIFICATION_EVENT: EventTypeOpts<ReportKiVerificationEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.KiVerification,
  schema: kiVerificationEventSchema,
};

export type MemoryCallOutcome = Exclude<ContextEngineOutcome, 'aborted'>;

interface MemoryCallEventParams {
  outcome: MemoryCallOutcome;
  total_ms: number;
  error_type?: string;
}

const memoryCallEventSchema: RootSchema<MemoryCallEventParams> = {
  outcome: {
    type: 'keyword',
    _meta: {
      description: 'The call outcome: "success" or "failure".',
      optional: false,
    },
  },
  total_ms: {
    type: 'long',
    _meta: {
      description: 'Milliseconds from the start of the call until its outcome was known.',
      optional: false,
    },
  },
  error_type: {
    type: 'keyword',
    _meta: {
      description:
        'Error type on failure: the error name, e.g. "Forbidden" or "ResponseError"; "unknown" otherwise.',
      optional: true,
    },
  },
};

export type RememberOperation = 'create' | 'revise';

export interface ReportRememberEventParams extends MemoryCallEventParams {
  operation: RememberOperation;
}

const rememberEventSchema: RootSchema<ReportRememberEventParams> = {
  ...memoryCallEventSchema,
  operation: {
    type: 'keyword',
    _meta: {
      description:
        'What the call attempted: "create" for a new memory, "revise" for an existing one.',
      optional: false,
    },
  },
};

const REMEMBER_EVENT: EventTypeOpts<ReportRememberEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.Remember,
  schema: rememberEventSchema,
};

export interface ReportSaveEventParams extends MemoryCallEventParams {
  events_saved?: number;
  events_failed?: number;
}

const saveEventSchema: RootSchema<ReportSaveEventParams> = {
  ...memoryCallEventSchema,
  events_saved: {
    type: 'long',
    _meta: {
      description: 'Number of session events stored. Present on success.',
      optional: true,
    },
  },
  events_failed: {
    type: 'long',
    _meta: {
      description: 'Number of session events Elasticsearch rejected. Present on success.',
      optional: true,
    },
  },
};

const SAVE_EVENT_EVENT: EventTypeOpts<ReportSaveEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.SaveEvent,
  schema: saveEventSchema,
};

export interface ReportForgetEventParams extends MemoryCallEventParams {
  memories_forgotten?: number;
  memories_already_forgotten?: number;
  memories_not_found?: number;
  memories_failed?: number;
}

const forgetEventSchema: RootSchema<ReportForgetEventParams> = {
  ...memoryCallEventSchema,
  memories_forgotten: {
    type: 'long',
    _meta: {
      description: 'Number of session memories and KIs soft-deleted. Present on success.',
      optional: true,
    },
  },
  memories_already_forgotten: {
    type: 'long',
    _meta: {
      description: 'Number of session memories and KIs already forgotten. Present on success.',
      optional: true,
    },
  },
  memories_not_found: {
    type: 'long',
    _meta: {
      description: 'Number of session memories and KIs not found. Present on success.',
      optional: true,
    },
  },
  memories_failed: {
    type: 'long',
    _meta: {
      description:
        'Number of session memories and KIs that failed to be forgotten. Present on success.',
      optional: true,
    },
  },
};

const FORGET_EVENT: EventTypeOpts<ReportForgetEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.Forget,
  schema: forgetEventSchema,
};

export interface ReportListMemoriesEventParams extends MemoryCallEventParams {
  session_scoped: boolean;
  memories_returned?: number;
  limit_reached?: boolean;
}

const listMemoriesEventSchema: RootSchema<ReportListMemoriesEventParams> = {
  ...memoryCallEventSchema,
  session_scoped: {
    type: 'boolean',
    _meta: {
      description: 'Whether the list was narrowed to one session. The session id is not reported.',
      optional: false,
    },
  },
  memories_returned: {
    type: 'long',
    _meta: {
      description: 'Number of memories the list returned. Present on success.',
      optional: true,
    },
  },
  limit_reached: {
    type: 'boolean',
    _meta: {
      description:
        'Whether the list returned as many memories as one list can, so older ones may be left out. Present on success.',
      optional: true,
    },
  },
};

const LIST_MEMORIES_EVENT: EventTypeOpts<ReportListMemoriesEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.ListMemories,
  schema: listMemoriesEventSchema,
};

export interface ReportAiIndexExportEventParams {
  ai_index_id: string;
  managed?: boolean;
  outcome: ContextEngineOutcome;
  total_ms: number;
  items_written?: number;
  bytes_written?: number;
  error_type?: string;
}

const aiIndexExportEventSchema: RootSchema<ReportAiIndexExportEventParams> = {
  ai_index_id: {
    type: 'keyword',
    _meta: {
      description: 'The id of the AI index that was exported.',
      optional: false,
    },
  },
  managed: {
    type: 'boolean',
    _meta: {
      description:
        'Whether the AI index is managed (registered from code). Absent when the export failed before its first read.',
      optional: true,
    },
  },
  outcome: {
    type: 'keyword',
    _meta: {
      description:
        'The export outcome: "success" when the whole file was sent, "failure" when it could not be read, or "aborted" when the reader closed the response before the end.',
      optional: false,
    },
  },
  total_ms: {
    type: 'long',
    _meta: {
      description:
        'Milliseconds from the start of the request until the response ended or was cut short.',
      optional: false,
    },
  },
  items_written: {
    type: 'long',
    _meta: {
      description:
        'Number of Knowledge Indicators written to the file. Present once the response started.',
      optional: true,
    },
  },
  bytes_written: {
    type: 'long',
    _meta: {
      description:
        'Number of compressed bytes written to the response. Present once the response started.',
      optional: true,
    },
  },
  error_type: {
    type: 'keyword',
    _meta: {
      description:
        'Error type on failure: the error name, e.g. "AiIndexNotFoundError" or "ResponseError"; "unknown" otherwise.',
      optional: true,
    },
  },
};

const AI_INDEX_EXPORT_EVENT: EventTypeOpts<ReportAiIndexExportEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.AiIndexExport,
  schema: aiIndexExportEventSchema,
};

export interface RecallStoreCountPayload {
  total: number;
}

export interface RecallStoreCountsPayload {
  total: number;
  session_events: RecallStoreCountPayload;
  session_memory: RecallStoreCountPayload;
  ai_index: RecallStoreCountPayload;
}

export interface ReportRecallEventParams extends MemoryCallEventParams {
  tokens_returned?: number;
  candidates_reranked?: RecallStoreCountsPayload;
  results_returned?: RecallStoreCountsPayload;
}

const recallStoreCountSchema = (description: string): SchemaObject<RecallStoreCountPayload> => ({
  properties: {
    total: {
      type: 'long',
      _meta: {
        description,
        optional: false,
      },
    },
  },
  _meta: {
    description,
    optional: false,
  },
});

const recallStoreCountsSchema = (
  description: string
): SchemaObject<RecallStoreCountsPayload | undefined> => ({
  properties: {
    total: {
      type: 'long',
      _meta: {
        description: 'Total count across all stores.',
        optional: false,
      },
    },
    session_events: recallStoreCountSchema('Count from session_events.'),
    session_memory: recallStoreCountSchema('Count from session_memory.'),
    ai_index: recallStoreCountSchema('Count across all AI indices combined.'),
  },
  _meta: {
    description,
    optional: true,
  },
});

const recallEventSchema: RootSchema<ReportRecallEventParams> = {
  ...memoryCallEventSchema,
  tokens_returned: {
    type: 'long',
    _meta: {
      description:
        'Estimated tokens in the packed recall response (0 when empty). Present on success.',
      optional: true,
    },
  },
  candidates_reranked: recallStoreCountsSchema(
    'Number of candidates passed to the reranker, total and by store. Present on success.'
  ),
  results_returned: recallStoreCountsSchema(
    'Number of results returned after token-budget packing, total and by store. Present on success.'
  ),
};

const RECALL_EVENT: EventTypeOpts<ReportRecallEventParams> = {
  eventType: CONTEXT_ENGINE_EVENT_TYPES.Recall,
  schema: recallEventSchema,
};

export const contextEngineServerEbtEvents: Array<EventTypeOpts<object>> = [
  KI_CREATE_EVENT,
  KI_UPDATE_EVENT,
  KI_DELETE_EVENT,
  KI_RESTORE_EVENT,
  KI_VERIFICATION_EVENT,
  REMEMBER_EVENT,
  SAVE_EVENT_EVENT,
  FORGET_EVENT,
  LIST_MEMORIES_EVENT,
  AI_INDEX_EXPORT_EVENT,
  RECALL_EVENT,
];

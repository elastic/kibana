/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import DREAMING_YAML from './dreaming.yaml';
import DREAMING_BATCH_YAML from './dreaming_batch.yaml';
import TRANSCRIPT_DREAMING_YAML from './dreaming_transcripts.yaml';
import TRANSCRIPT_DREAMING_BATCH_YAML from './dreaming_transcripts_batch.yaml';
import FEEDBACK_ANALYSIS_YAML from './feedback_analysis.yaml';
import MAINTENANCE_YAML from './maintenance.yaml';
import RELATIONSHIPS_YAML from './relationships.yaml';
import RELATIONSHIPS_BATCH_YAML from './relationships_batch.yaml';
import type { ManagedWorkflowDefinition, ManagedWorkflowTemplateValues } from '../../types';

export {
  CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW,
  CONTEXT_ENGINE_ACTION_RESOLVE_REVIEW_ITEM_WORKFLOW_ID,
} from './actions/action_resolve_review_item';

export const CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID =
  'system-context-engine-feedback-analysis';

export interface ContextEngineFeedbackAnalysisWorkflowTemplateValues extends ManagedWorkflowTemplateValues {
  /** The AI index this instance analyzes. */
  aiIndexId: string;
  /** How often the workflow runs. */
  intervalMinutes: number;
}

// `restorable` rather than `enforced`: an instance is enabled after install, by the request of
// whoever turned analysis on, and that enablement is what holds its Task Manager trigger. Enforced
// enablement reapplies the template's `enabled` on every managed update, which would unschedule a
// running instance the next time this definition ships a new version.
const CONTEXT_ENGINE_WORKFLOW_MANAGEMENT = {
  lifecycle: 'dynamic',
  versionStrategy: 'auto',
  enablement: 'restorable',
} as const;

const renderTemplate = (template: string, values: Record<string, string | number>): string =>
  Object.entries(values).reduce(
    (yaml, [token, value]) => yaml.split(token).join(String(value)),
    template
  );

export const CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW = {
  id: CONTEXT_ENGINE_FEEDBACK_ANALYSIS_WORKFLOW_ID,
  pluginId: 'contextEngine',
  version: 1,
  billable: false,
  yamlTemplate: ({ aiIndexId, intervalMinutes }) =>
    renderTemplate(FEEDBACK_ANALYSIS_YAML, {
      __AI_INDEX_ID__: aiIndexId,
      __INTERVAL_MINUTES__: intervalMinutes,
    }),
  management: CONTEXT_ENGINE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition<ContextEngineFeedbackAnalysisWorkflowTemplateValues>;

export const CONTEXT_ENGINE_DREAMING_WORKFLOW_ID = 'system-context-engine-dreaming';

export interface ContextEngineDreamingWorkflowTemplateValues extends ManagedWorkflowTemplateValues {
  /** The AI index this instance dreams for. */
  aiIndexId: string;
  /** Unique per AI index and space. */
  instanceKey: string;
  /** The AI index backing store. */
  memoriesIndex: string;
  /** How often the workflow runs. */
  intervalMinutes: number;
  /** The AI connector id; empty for Context Engine's default model. */
  connectorId: string;
  /**
   * Minutes the transcript read leaves recently saved events for the next run. Only transcript
   * dreaming uses it; when missing, it is {@link DEFAULT_TRANSCRIPT_SETTLE_MINUTES}.
   */
  settleMinutes?: number;
  instructions: string;
  factTypes: Array<{ type: string; description?: string }>;
  entityTypes: Array<{ type: string; description?: string; attributes?: string[] }>;
  /**
   * The relationship types to link, each with the entity types its ends may have; when empty, the
   * relationships step is skipped.
   */
  relationshipTypes: Array<{ type: string; description?: string; from?: string[]; to?: string[] }>;
}

/** Keep equal to the default of the `context-engine.readSessionTranscripts` step's `settle_minutes`. */
const DEFAULT_TRANSCRIPT_SETTLE_MINUTES = 5;
/** Keep equal to `MAX_MAINTENANCE_LISTED_CHANGES` in `gather_maintenance.ts`. */
const MAX_MAINTENANCE_LISTED_CHANGES = 1000;

const TEMPLATE_TOKEN = /__[A-Z_]+__/g;

const renderJsonTemplate = (template: string, values: Record<string, unknown>): string =>
  template.replace(TEMPLATE_TOKEN, (token) =>
    token in values
      ? typeof values[token] === 'number'
        ? String(values[token])
        : JSON.stringify(values[token])
      : token
  );

/** The concurrency key shared by every workflow that writes an AI index's long-term memory. */
export const memoryConcurrencyKeyFor = (instanceKey: string): string =>
  `context-engine-memory-${instanceKey}`;

/** Consolidates the session memories of one AI index into long-term facts and entities. */
export const CONTEXT_ENGINE_DREAMING_WORKFLOW = {
  id: CONTEXT_ENGINE_DREAMING_WORKFLOW_ID,
  pluginId: 'contextEngine',
  version: 12,
  billable: false,
  yamlTemplate: (values) =>
    renderJsonTemplate(DREAMING_YAML, {
      __NAME__: `Dreaming: ${values.aiIndexId}`,
      __AI_INDEX_ID__: values.aiIndexId,
      __CONCURRENCY_KEY__: memoryConcurrencyKeyFor(values.instanceKey),
      __INTERVAL_MINUTES__: values.intervalMinutes,
      __BATCH_WORKFLOW_ID__: `${CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID}-${values.instanceKey}`,
    }),
  management: CONTEXT_ENGINE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition<ContextEngineDreamingWorkflowTemplateValues>;

export const CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID = 'system-context-engine-batch-dreaming';

/** The same config as dreaming: a batch is consolidated with its types and instructions. */
export type ContextEngineDreamingBatchWorkflowTemplateValues =
  ContextEngineDreamingWorkflowTemplateValues;

/**
 * Consolidates one batch of memories into long-term facts and entities, against the existing ones
 * most like the batch.
 */
export const CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW = {
  id: CONTEXT_ENGINE_DREAMING_BATCH_WORKFLOW_ID,
  pluginId: 'contextEngine',
  version: 3,
  billable: false,
  yamlTemplate: (values) =>
    renderJsonTemplate(DREAMING_BATCH_YAML, {
      __NAME__: `Dreaming batch: ${values.aiIndexId}`,
      __AI_INDEX_ID__: values.aiIndexId,
      __MEMORIES_INDEX__: values.memoriesIndex,
      __CONNECTOR_ID__: values.connectorId,
      __INSTRUCTIONS__: values.instructions,
      __FACT_TYPES__: values.factTypes,
      __ENTITY_TYPES__: values.entityTypes,
    }),
  management: CONTEXT_ENGINE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition<ContextEngineDreamingBatchWorkflowTemplateValues>;

export const CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID =
  'system-context-engine-transcript-dreaming';

/** The same config as dreaming, which transcript dreaming runs alongside on the same schedule. */
export type ContextEngineTranscriptDreamingWorkflowTemplateValues =
  ContextEngineDreamingWorkflowTemplateValues;

/**
 * Extracts long-term facts and entities from the agent conversations saved as session events for
 * one AI index.
 */
export const CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW = {
  id: CONTEXT_ENGINE_TRANSCRIPT_DREAMING_WORKFLOW_ID,
  pluginId: 'contextEngine',
  version: 12,
  billable: false,
  yamlTemplate: (values) =>
    renderJsonTemplate(TRANSCRIPT_DREAMING_YAML, {
      __NAME__: `Transcript dreaming: ${values.aiIndexId}`,
      __AI_INDEX_ID__: values.aiIndexId,
      __CONCURRENCY_KEY__: memoryConcurrencyKeyFor(values.instanceKey),
      __INTERVAL_MINUTES__: values.intervalMinutes,
      __SETTLE_MINUTES__: values.settleMinutes ?? DEFAULT_TRANSCRIPT_SETTLE_MINUTES,
      __BATCH_WORKFLOW_ID__: `${CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID}-${values.instanceKey}`,
    }),
  management: CONTEXT_ENGINE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition<ContextEngineTranscriptDreamingWorkflowTemplateValues>;

export const CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID =
  'system-context-engine-transcript-dreaming-batch';

/** The same config as dreaming: a batch is extracted with its types and instructions. */
export type ContextEngineTranscriptDreamingBatchWorkflowTemplateValues =
  ContextEngineDreamingWorkflowTemplateValues;

/**
 * Extracts long-term facts and entities from one batch of agent turns, without reading the AI
 * index's existing ones.
 */
export const CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW = {
  id: CONTEXT_ENGINE_TRANSCRIPT_DREAMING_BATCH_WORKFLOW_ID,
  pluginId: 'contextEngine',
  version: 10,
  billable: false,
  yamlTemplate: (values) =>
    renderJsonTemplate(TRANSCRIPT_DREAMING_BATCH_YAML, {
      __NAME__: `Transcript dreaming batch: ${values.aiIndexId}`,
      __AI_INDEX_ID__: values.aiIndexId,
      __CONNECTOR_ID__: values.connectorId,
      __INSTRUCTIONS__: values.instructions,
      __FACT_TYPES__: values.factTypes,
      __ENTITY_TYPES__: values.entityTypes,
    }),
  management: CONTEXT_ENGINE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition<ContextEngineTranscriptDreamingBatchWorkflowTemplateValues>;

export const CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID = 'system-context-engine-relationships';

/** The same config as dreaming, which the relationships workflow runs alongside. */
export type ContextEngineRelationshipsWorkflowTemplateValues =
  ContextEngineDreamingWorkflowTemplateValues;

/**
 * Links the long-term facts and entities of one AI index with the relationship types of its
 * dreaming config, as they change: creates, updates and deletes their relationships.
 */
export const CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW = {
  id: CONTEXT_ENGINE_RELATIONSHIPS_WORKFLOW_ID,
  pluginId: 'contextEngine',
  version: 6,
  billable: false,
  yamlTemplate: (values) =>
    renderJsonTemplate(RELATIONSHIPS_YAML, {
      __NAME__: `Relationships: ${values.aiIndexId}`,
      __AI_INDEX_ID__: values.aiIndexId,
      __CONCURRENCY_KEY__: memoryConcurrencyKeyFor(values.instanceKey),
      __MEMORIES_INDEX__: values.memoriesIndex,
      __INTERVAL_MINUTES__: values.intervalMinutes,
      __BATCH_WORKFLOW_ID__: `${CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID}-${values.instanceKey}`,
    }),
  management: CONTEXT_ENGINE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition<ContextEngineRelationshipsWorkflowTemplateValues>;

export const CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID =
  'system-context-engine-batch-relationships';

/** The same config as dreaming: a batch is linked with its relationship types and instructions. */
export type ContextEngineRelationshipsBatchWorkflowTemplateValues =
  ContextEngineDreamingWorkflowTemplateValues;

/**
 * Links one batch of facts and entities with relationships, against the existing entities, facts
 * and relationships most like the batch.
 */
export const CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW = {
  id: CONTEXT_ENGINE_RELATIONSHIPS_BATCH_WORKFLOW_ID,
  pluginId: 'contextEngine',
  version: 3,
  billable: false,
  yamlTemplate: (values) =>
    renderJsonTemplate(RELATIONSHIPS_BATCH_YAML, {
      __NAME__: `Relationships batch: ${values.aiIndexId}`,
      __AI_INDEX_ID__: values.aiIndexId,
      __MEMORIES_INDEX__: values.memoriesIndex,
      __CONNECTOR_ID__: values.connectorId,
      __INSTRUCTIONS__: values.instructions,
      __RELATIONSHIP_TYPES__: values.relationshipTypes,
    }),
  management: CONTEXT_ENGINE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition<ContextEngineRelationshipsBatchWorkflowTemplateValues>;

export const CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID = 'system-context-engine-maintenance';

/** The part of the dreaming config maintenance reuses, and its own settings. */
export interface ContextEngineMaintenanceWorkflowTemplateValues
  extends
    ManagedWorkflowTemplateValues,
    Pick<
      ContextEngineDreamingWorkflowTemplateValues,
      'aiIndexId' | 'instanceKey' | 'connectorId' | 'instructions'
    > {
  /** How often maintenance runs. */
  maintenanceIntervalMinutes: number;
  /** `report` plans changes and writes nothing; `apply` writes them. */
  maintenanceMode: 'report' | 'apply';
  /** Slider preset for settling contradictions vs. routing them to review. Defaults to `auto`. */
  maintenanceConflictResolution?: 'review_all' | 'conservative' | 'balanced' | 'auto';
}

/**
 * Maintains the long-term facts and entities of one AI index: merges duplicates, settles
 * contradictions, rewrites items whose memories were deleted, refreshes entity summaries, and
 * removes duplicate and inverse relationships.
 */
export const CONTEXT_ENGINE_MAINTENANCE_WORKFLOW = {
  id: CONTEXT_ENGINE_MAINTENANCE_WORKFLOW_ID,
  pluginId: 'contextEngine',
  version: 5,
  billable: false,
  yamlTemplate: (values) =>
    renderJsonTemplate(MAINTENANCE_YAML, {
      __NAME__: `Memory maintenance: ${values.aiIndexId}`,
      __AI_INDEX_ID__: values.aiIndexId,
      __CONCURRENCY_KEY__: memoryConcurrencyKeyFor(values.instanceKey),
      __INTERVAL_MINUTES__: values.maintenanceIntervalMinutes,
      __CONNECTOR_ID__: values.connectorId,
      __INSTRUCTIONS__: values.instructions,
      __MODE__: values.maintenanceMode,
      __CONFLICT_RESOLUTION__: values.maintenanceConflictResolution ?? 'auto',
      __MAX_LISTED_CHANGES__: MAX_MAINTENANCE_LISTED_CHANGES,
    }),
  management: CONTEXT_ENGINE_WORKFLOW_MANAGEMENT,
} as const satisfies ManagedWorkflowDefinition<ContextEngineMaintenanceWorkflowTemplateValues>;

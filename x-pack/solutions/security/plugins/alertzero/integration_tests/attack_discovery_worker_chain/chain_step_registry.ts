/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { StepCategory } from '@kbn/workflows';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import type { ServerHandlerStepDefinition } from '@kbn/workflows-extensions/server';
import { getConversationMetadataStepCommonDefinition } from '@kbn/agent-builder-plugin/common/workflows/steps/get_conversation_metadata';
import { updateConversationMetadataStepCommonDefinition } from '@kbn/agent-builder-plugin/common/workflows/steps/update_conversation_metadata';
import { createConversationStepCommonDefinition } from '@kbn/agent-builder-plugin/common/workflows/steps/create_conversation';
import { addAttachmentStepCommonDefinition } from '@kbn/agent-builder-plugin/common/workflows/steps/attachment_add';
import { readAttachmentStepCommonDefinition } from '@kbn/agent-builder-plugin/common/workflows/steps/attachment_read';
import { updateAttachmentStepCommonDefinition } from '@kbn/agent-builder-plugin/common/workflows/steps/attachment_update';
import { runAgentStepCommonDefinition } from '@kbn/agent-builder-plugin/common/step_types/run_agent_step';
import { reopenInvestigationStepCommonDefinition } from '@kbn/agentic-investigations-plugin/common/investigations/step_types';
import { createKiStepCommonDefinition } from '@kbn/context-engine-plugin/common/step_types/create_ki';
import { reportWorkerOutcomeStepCommonDefinition } from '../../common/step_types/report_worker_outcome_step';
import { getRemoteIndexTargetsStepDefinition } from '../../server/step_types/remote_index_targets';

/**
 * Local mirror of `security.setAttackStatus`'s contract (id + input/output shape).
 *
 * Not imported from `@kbn/security-solution-plugin`: that plugin already depends on
 * `@kbn/alertzero-plugin`, so the reverse edge makes the moon project graph cyclic and
 * blocks `kbn bootstrap`. Hand-copied from `set_attack_status_step_common.ts`, so it
 * is a known blind spot: a change to the real contract does not reach this suite.
 */
const setAttackStatusIdsBase = lazySchema(() =>
  z.object({
    ids: z.union([z.string().min(1).max(256), z.array(z.string().min(1).max(256)).min(1)]),
    update_related_alerts: z.boolean().optional().default(false),
  })
);
const setAttackStatusStepCommonDefinition = {
  id: 'security.setAttackStatus' as const,
  category: StepCategory.KibanaSecurity,
  label: 'Set Attack Status',
  description: 'Change the status of one or multiple attacks to open, acknowledged, or closed.',
  inputSchema: lazySchema(() =>
    z.discriminatedUnion('status', [
      setAttackStatusIdsBase.extend({
        status: z.literal('closed'),
        reason: z.string().min(1).max(1024).optional(),
      }),
      setAttackStatusIdsBase.extend({
        status: z.enum(['open', 'acknowledged']),
      }),
    ])
  ),
  outputSchema: lazySchema(() =>
    z.object({
      success: z.boolean(),
      message: z.string().max(1000).optional(),
    })
  ),
};

/**
 * Local mirror of `security.setAlertTags`'s contract, same reason as
 * `setAttackStatusStepCommonDefinition`: importing from
 * `@kbn/security-solution-plugin` would make the moon project graph cyclic.
 */
const setAlertTagsStepCommonDefinition = {
  id: 'security.setAlertTags' as const,
  category: StepCategory.KibanaSecurity,
  label: 'Set Alert Tags',
  description: 'Add or remove tags on one or multiple alerts.',
  inputSchema: lazySchema(() =>
    z.union([
      z.object({
        alert_ids: z.union([
          z.string().min(1).max(256),
          z.array(z.string().min(1).max(256)).min(1),
        ]),
        tags_to_add: z.array(z.string().min(1)).min(1),
        tags_to_remove: z.array(z.string().min(1)).default([]),
      }),
      z.object({
        alert_ids: z.union([
          z.string().min(1).max(256),
          z.array(z.string().min(1).max(256)).min(1),
        ]),
        tags_to_add: z.array(z.string().min(1)).default([]),
        tags_to_remove: z.array(z.string().min(1)).min(1),
      }),
    ])
  ),
  outputSchema: lazySchema(() =>
    z.object({
      success: z.boolean(),
      message: z.string().max(1000).optional(),
    })
  ),
};

/**
 * One conversation record: metadata plus every attachment, versioned.
 *
 * Modeled as a Map keyed by conversation id so the fake behaves like the real
 * `ai.conversation.*` / `ai.attachment.*` steps do for THIS suite's purposes —
 * good enough to prove the chain reads back what it wrote, not a reimplementation
 * of Agent Builder's conversation service.
 */
export interface FakeConversation {
  id: string;
  /** The conversation's display title, as `ai.conversation.create` stored it. */
  title: string;
  templateId?: string;
  metadata: Record<string, unknown>;
  attachments: Map<string, { type: string; data: unknown; version: number }>;
}

/** One `security.setAttackStatus` call as the fake handler received it. */
export interface AttackStatusCall {
  ids: string[];
  status: string;
  reason?: string;
  /** After the schema's `default(false)`, as the real handler reads it. */
  updateRelatedAlerts: boolean;
}

/** A rendered `with:` that failed its step's `inputSchema`. */
export interface InputSchemaViolation {
  stepType: string;
  stepId: string;
  issues: string;
}

export interface FakeAlertZeroBackend {
  conversations: Map<string, FakeConversation>;
  /** Every `security.setAttackStatus` call, in order, for assertions. */
  attackStatusCalls: AttackStatusCall[];
  /**
   * Every rendered input that failed its step's `inputSchema`. The engine hands a
   * custom step its rendered `with:` without parsing it, so the fakes parse it
   * themselves; a violation also fails the step, but a step with `on-failure:
   * continue` would swallow that, so the suite asserts this list stays empty.
   */
  inputSchemaViolations: InputSchemaViolation[];
  /** Every `security.setAlertTags` call, in order, for assertions. */
  alertTagCalls: Array<{ alertIds: string[]; tagsToAdd: string[]; tagsToRemove: string[] }>;
  /** Every `alertzero.reportWorkerOutcome` event payload, in order. */
  workerOutcomeEvents: Array<Record<string, unknown>>;
  /** Every knowledge indicator `context-engine.createKi` wrote, keyed by ki_id. */
  knowledgeIndicators: Map<string, { ai_index_id: string; ki: unknown }>;
  /**
   * Plants an Investigation before the review runs, as an earlier review of the same
   * attack would have left it. `ai.conversation.create` then conflicts on it the way
   * the real one does on a re-review, and the review carries on against the planted
   * record.
   */
  seedInvestigation: (seed: { id: string; status: 'open' | 'closed'; title: string }) => void;
  /**
   * Queue of canned `ai.agent` responses for the FP/TP `analyze` step, consumed
   * one per call in order. Throws if the queue runs dry, so a suite that forgot
   * to queue a verdict fails loudly rather than silently degrading to
   * `inconclusive` and passing for the wrong reason.
   *
   * Shape matches the merged `attack_discovery_fp_tp_analysis.yaml` `analyze`
   * step's `structured_output` schema: `verdict`, `summary_markdown`, `checks`,
   * and `claims` are required; `rationale_markdown` is the only optional field.
   * The schema has no `confidence` or `reasoning_summary` fields.
   */
  queueAgentVerdict: (verdict: {
    verdict: 'false_positive' | 'true_positive' | 'inconclusive';
    summary_markdown: string;
    rationale_markdown?: string;
    checks: unknown[];
    claims: Record<string, unknown>;
  }) => void;
  agentCallCount: () => number;
}

/**
 * Parses each rendered input against the definition's own `inputSchema` before the
 * handler runs. The engine renders `with:` and hands it over unparsed, so without
 * this a payload that breaks the shipped contract would reach a fake that accepts it.
 */
const withInputValidation = (
  definition: ServerHandlerStepDefinition,
  violations: InputSchemaViolation[]
): ServerHandlerStepDefinition => ({
  ...definition,
  handler: async (context) => {
    const result = definition.inputSchema.safeParse(context.input);
    if (!result.success) {
      const issues = result.error.issues
        .map(({ path, message }) => `${path.join('.') || '<root>'}: ${message}`)
        .join('; ');
      violations.push({ stepType: definition.id, stepId: context.stepId, issues });
      return {
        error: new Error(`fake ${definition.id}: input violates inputSchema (${issues})`),
      };
    }
    return definition.handler(context);
  },
});

/** The title prefix the shipped `investigations.reopen` handler applies (once). */
const REOPEN_TITLE_PREFIX = '[Reopen] ';

const CONVERSATION_TEMPLATE_DEFAULT_METADATA: Record<string, Record<string, unknown>> = {
  investigation: { status: 'open' },
};

/**
 * Builds the fake backend AND every step definition the AlertZero worker chain
 * needs beyond what the shared `WorkflowRunFixture` already provides
 * (`workflow.execute`, `data.set`, `switch`, `parallel`, connectors, …).
 *
 * Every definition here reuses the REAL `*StepCommonDefinition` — schema and all
 * — from the plugin that ships it, and fakes only the `handler`, except
 * `security.setAttackStatus` and `security.setAlertTags`, whose schemas are local
 * mirrors (see above). Each handler parses its rendered input against that schema
 * first (`withInputValidation`), so a `with:` that no longer validates fails the
 * step and is recorded in `inputSchemaViolations` instead of being absorbed.
 */
export const createFakeAlertZeroBackend = (): {
  backend: FakeAlertZeroBackend;
  stepDefinitions: unknown[];
} => {
  const conversations = new Map<string, FakeConversation>();
  const attackStatusCalls: AttackStatusCall[] = [];
  const inputSchemaViolations: InputSchemaViolation[] = [];
  const alertTagCalls: FakeAlertZeroBackend['alertTagCalls'] = [];
  const workerOutcomeEvents: FakeAlertZeroBackend['workerOutcomeEvents'] = [];
  const knowledgeIndicators = new Map<string, { ai_index_id: string; ki: unknown }>();
  const agentVerdictQueue: Array<{
    verdict: 'false_positive' | 'true_positive' | 'inconclusive';
    summary_markdown: string;
    rationale_markdown?: string;
    checks: unknown[];
    claims: Record<string, unknown>;
  }> = [];
  let agentCalls = 0;

  const getConversation = (id: string): FakeConversation => {
    const existing = conversations.get(id);
    if (!existing) {
      throw new Error(`fake backend: no conversation ${id} — was ai.conversation.create run?`);
    }
    return existing;
  };

  const createConversationStep = createServerStepDefinition({
    ...createConversationStepCommonDefinition,
    handler: async (context) => {
      const input = context.input as {
        conversation_id?: string;
        title?: string;
        template_id?: string;
        agent_id?: string;
        metadata?: Record<string, unknown>;
      };
      const id = input.conversation_id ?? `fake-conversation-${conversations.size + 1}`;
      if (conversations.has(id)) {
        // The real create indexes with `op_type: 'create'`, so a second review of the
        // same attack conflicts and emits nothing; the review tolerates exactly that.
        return { error: new Error(`Conversation ${id} already exists (409 conflict)`) };
      }
      const templateDefaults = input.template_id
        ? (CONVERSATION_TEMPLATE_DEFAULT_METADATA[input.template_id] ?? {})
        : {};
      conversations.set(id, {
        id,
        title: input.title ?? '',
        templateId: input.template_id,
        metadata: { ...templateDefaults, ...(input.metadata ?? {}) },
        attachments: new Map(),
      });
      return {
        output: {
          conversation_id: id,
          agent_id: input.agent_id ?? 'default',
          ...(input.template_id ? { template_id: input.template_id } : {}),
          metadata: conversations.get(id)!.metadata,
        },
      };
    },
  });

  const getConversationMetadataStep = createServerStepDefinition({
    ...getConversationMetadataStepCommonDefinition,
    handler: async (context) => {
      const { conversation_id: conversationId } = context.input as { conversation_id: string };
      const conversation = conversations.get(conversationId);
      return { output: { metadata: conversation?.metadata ?? {} } };
    },
  });

  const updateConversationMetadataStep = createServerStepDefinition({
    ...updateConversationMetadataStepCommonDefinition,
    handler: async (context) => {
      const input = context.input as {
        conversation_id: string;
        updates: Record<string, unknown>;
      };
      const conversation = getConversation(input.conversation_id);
      const changedFields = Object.entries(input.updates)
        .filter(([key, value]) => conversation.metadata[key] !== value)
        .map(([key]) => key);
      conversation.metadata = { ...conversation.metadata, ...input.updates };
      return {
        output: {
          conversation_id: conversation.id,
          changed_fields: changedFields,
          metadata: conversation.metadata,
        },
      };
    },
  });

  const addAttachmentStep = createServerStepDefinition({
    ...addAttachmentStepCommonDefinition,
    handler: async (context) => {
      const input = context.input as {
        conversation_id: string;
        id?: string;
        type: string;
        data?: unknown;
        origin?: string;
      };
      const conversation = getConversation(input.conversation_id);
      const attachmentId = input.id ?? `attachment-${conversation.attachments.size + 1}`;
      if (conversation.attachments.has(attachmentId)) {
        // Mirrors the real service's version conflict on a duplicate id, which
        // `attach_alert_batch`/`attach_discovery` in the review rely on to
        // detect a re-review (see `refresh_verdict`'s `if`).
        return {
          output: { attachment_id: attachmentId, type: input.type, current_version: 1 },
          error: new Error(`Attachment ${attachmentId} already exists on ${conversation.id}`),
        };
      }
      conversation.attachments.set(attachmentId, {
        type: input.type,
        data: input.data ?? { origin: input.origin },
        version: 1,
      });
      return { output: { attachment_id: attachmentId, type: input.type, current_version: 1 } };
    },
  });

  const readAttachmentStep = createServerStepDefinition({
    ...readAttachmentStepCommonDefinition,
    handler: async (context) => {
      const input = context.input as { conversation_id: string; attachment_id: string };
      const conversation = getConversation(input.conversation_id);
      const attachment = conversation.attachments.get(input.attachment_id);
      if (!attachment) {
        return {
          output: { data: null, version: 0 },
          error: new Error(`Attachment ${input.attachment_id} not found`),
        };
      }
      return { output: { data: attachment.data, version: attachment.version } };
    },
  });

  const updateAttachmentStep = createServerStepDefinition({
    ...updateAttachmentStepCommonDefinition,
    handler: async (context) => {
      const input = context.input as {
        conversation_id: string;
        attachment_id: string;
        data?: unknown;
        description?: string;
      };
      const conversation = getConversation(input.conversation_id);
      const existing = conversation.attachments.get(input.attachment_id);
      const nextVersion = (existing?.version ?? 0) + 1;
      conversation.attachments.set(input.attachment_id, {
        type: existing?.type ?? 'unknown',
        data: input.data ?? existing?.data,
        version: nextVersion,
      });
      return {
        output: { attachment_id: input.attachment_id, current_version: nextVersion },
      };
    },
  });

  const setAttackStatusStep = createServerStepDefinition({
    ...setAttackStatusStepCommonDefinition,
    handler: async (context) => {
      const input = context.input as {
        ids: string | string[];
        status: 'open' | 'acknowledged' | 'closed';
        reason?: string;
        update_related_alerts?: boolean;
      };
      const ids = Array.isArray(input.ids) ? input.ids : [input.ids];
      attackStatusCalls.push({
        ids,
        status: input.status,
        reason: input.reason,
        updateRelatedAlerts: input.update_related_alerts ?? false,
      });
      return {
        output: {
          success: true,
          message: `Successfully updated status to ${input.status} for ${ids.length} attack(s)`,
        },
      };
    },
  });

  // `security.setAlertTags`: mirror schema, fake handler that records the call
  // for assertions (`tag_correlated_alerts` tags every correlated detection
  // alert `az:ad_correlated` before escalating).
  const setAlertTagsStep = createServerStepDefinition({
    ...setAlertTagsStepCommonDefinition,
    handler: async (context) => {
      const input = context.input as {
        alert_ids: string | string[];
        tags_to_add?: string[];
        tags_to_remove?: string[];
      };
      const alertIds = Array.isArray(input.alert_ids) ? input.alert_ids : [input.alert_ids];
      const tagsToAdd = input.tags_to_add ?? [];
      const tagsToRemove = input.tags_to_remove ?? [];
      alertTagCalls.push({ alertIds, tagsToAdd, tagsToRemove });
      return {
        output: {
          success: true,
          message: `Successfully updated tags for ${alertIds.length} alert(s)`,
        },
      };
    },
  });

  // `alertzero.reportWorkerOutcome`: REAL schema from alertzero's own common
  // (importable — same package). The handler records the event instead of
  // shipping telemetry, so the suite can assert on what was reported.
  const reportWorkerOutcomeStep = createServerStepDefinition({
    ...reportWorkerOutcomeStepCommonDefinition,
    handler: async (context) => {
      workerOutcomeEvents.push(context.input as Record<string, unknown>);
      return { output: { reported: true } };
    },
  });

  // `investigations.reopen`: schema is the REAL common definition; the handler
  // mirrors the shipped one against the fake conversation store. The AlertZero
  // proposal bridge runs it before every escalation, and `resolve_auto_approve`
  // reads `reopened` off it.
  const reopenInvestigationStep = createServerStepDefinition({
    ...reopenInvestigationStepCommonDefinition,
    handler: async (context) => {
      const { conversationId } = context.input as { conversationId: string };
      const conversation = getConversation(conversationId);
      if (conversation.metadata.status !== 'closed') {
        return { output: { reopened: false, title: conversation.title } };
      }
      // Same title rule as the shipped handler: prefix once, never twice.
      conversation.title = conversation.title.startsWith(REOPEN_TITLE_PREFIX)
        ? conversation.title
        : `${REOPEN_TITLE_PREFIX}${conversation.title}`;
      conversation.metadata = { ...conversation.metadata, status: 'open' };
      return { output: { reopened: true, title: conversation.title } };
    },
  });

  const createKiStep = createServerStepDefinition({
    ...createKiStepCommonDefinition,
    handler: async (context) => {
      const input = context.input as { ai_index_id: string; ki_id?: string; ki: unknown };
      const id = input.ki_id ?? `ki-${knowledgeIndicators.size + 1}`;
      knowledgeIndicators.set(id, { ai_index_id: input.ai_index_id, ki: input.ki });
      return { output: { id } };
    },
  });

  // `alertzero.resolveRemoteIndexTargets` is the REAL definition, with its one
  // dependency faked: the FP/TP analysis's `source_status` treats a failed or
  // `incomplete` resolution as "endpoint events could not be read" and rewrites
  // a `false_positive` verdict to `inconclusive` on that ground alone. The chain
  // under test has no remote clusters, so the space's data view names only local
  // patterns and is readable — the resolution neither fails nor is incomplete,
  // which is what leaves the agent's verdict standing.
  const remoteIndexTargetsStep = getRemoteIndexTargetsStepDefinition({
    readDefaultIndex: async () => ({ value: ['logs-endpoint.events.*'], readable: true }),
  });

  // `ai.agent`: schema and every config field are the REAL
  // `runAgentStepCommonDefinition` (agent_builder/common/step_types/run_agent_step),
  // per the approved design — only the handler is faked. A canned verdict is
  // consumed per call; running out means the suite under-queued and fails loudly
  // rather than silently degrading through the review's own `inconclusive`
  // fallback, which would mask exactly the seam this suite exists to exercise.
  const runAgentStep = createServerStepDefinition({
    ...runAgentStepCommonDefinition,
    handler: async () => {
      agentCalls += 1;
      const next = agentVerdictQueue.shift();
      if (!next) {
        throw new Error(
          `fake ai.agent: no queued verdict for call #${agentCalls} — call queueAgentVerdict() once per expected ai.agent invocation`
        );
      }
      return {
        output: {
          message: JSON.stringify(next),
          structured_output: next,
          metadata: {
            usage: { inputTokens: 0, outputTokens: 0, cachedTokens: 0, totalTokens: 0 },
          },
        },
      };
    },
  });

  const backend: FakeAlertZeroBackend = {
    conversations,
    attackStatusCalls,
    inputSchemaViolations,
    alertTagCalls,
    workerOutcomeEvents,
    knowledgeIndicators,
    seedInvestigation: ({ id, status, title }) => {
      conversations.set(id, {
        id,
        title,
        templateId: 'investigation',
        metadata: { ...CONVERSATION_TEMPLATE_DEFAULT_METADATA.investigation, status },
        attachments: new Map(),
      });
    },
    queueAgentVerdict: (verdict) => agentVerdictQueue.push(verdict),
    agentCallCount: () => agentCalls,
  };

  return {
    backend,
    stepDefinitions: (
      [
        createConversationStep,
        getConversationMetadataStep,
        updateConversationMetadataStep,
        addAttachmentStep,
        readAttachmentStep,
        updateAttachmentStep,
        setAttackStatusStep,
        setAlertTagsStep,
        reportWorkerOutcomeStep,
        reopenInvestigationStep,
        createKiStep,
        remoteIndexTargetsStep,
        runAgentStep,
      ] as ServerHandlerStepDefinition[]
    ).map((definition) => withInputValidation(definition, inputSchemaViolations)),
  };
};

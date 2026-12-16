/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';
import {
  HuntIoc,
  HuntIocType,
  HuntUnlinkedMatch,
  huntEvidenceFieldsSchema,
  huntResultSchema,
  isoDatetimeSchema,
} from '@kbn/alertzero-common';
import { ATTACHMENT_ENTITY_FIELDS } from './attachment_entity';
import { alertZeroAttachmentDataSchema } from './attachment_data_schema';
import { SEVERITY_LEVELS } from './attachment_enums';
import { EVENT_SOURCE_INDEX_ERROR, isAllowedEventSourceIndex } from './event_source_index';

/** Graded basis for why the SSE is a hit. */
const SSE_BASIS_LEVELS = ['ioc_strong', 'ioc_weak', 'behavior_only', 'ioc_and_behavior'] as const;

const matchedIocRefSchema = lazySchema(() =>
  z.object({
    type: HuntIocType,
    value: z.string().min(1).max(2048),
    field: z.string().min(1).max(128),
  })
);

const detectionMatchedOnSchema = lazySchema(() =>
  z.object({
    field: z.string().min(1).max(128),
    value: z.string().min(1).max(2048),
  })
);

const detectionSchema = lazySchema(() =>
  z
    .object({
      id: z.string().min(1).max(256),
      kind: z.enum(['ioc', 'behavior']),
      /** IOC type when `kind` is `ioc`; readers prefer it over parsing the id. */
      ioc_type: HuntIocType.optional(),
      technique_id: z.string().min(1).max(32).optional(),
      technique_name: z.string().min(1).max(256).optional(),
      /** ECS field the matching clause hit; required when `kind` is `ioc`. */
      field: z.string().min(1).max(128).optional(),
      basis: z.enum(SSE_BASIS_LEVELS),
      matched_on: z.array(detectionMatchedOnSchema).max(20),
      hosts: z.array(z.string().min(1).max(512)).max(50).optional(),
      users: z.array(z.string().min(1).max(512)).max(50).optional(),
      host_count: z.number().int().min(0).optional(),
      user_count: z.number().int().min(0).optional(),
      /** True when `host_count` / `user_count` is a lower bound: the producer capped the names it kept. */
      hosts_truncated: z.boolean().optional(),
      users_truncated: z.boolean().optional(),
      total: z.number().int().min(0),
      first_seen: isoDatetimeSchema.optional(),
      last_seen: isoDatetimeSchema.optional(),
      /** True when host/user/time came from the sampled hits, not aggregations. */
      from_sample: z.boolean().optional(),
    })
    .superRefine((detection, ctx) => {
      if (detection.kind === 'ioc' && detection.field === undefined) {
        ctx.addIssue({
          code: 'custom',
          message: 'field is required when kind is "ioc"',
          path: ['field'],
        });
      }
    })
);

/**
 * Significant Security Event (SSE) attachment schema.
 *
 * Lives in `alertzero/common/` (not `server/agent_builder/attachments/`) so the SSE mapper
 * (in `alertzero/server/services/watches/hunt/common/`) can import it directly across the
 * plugin boundary, without an HTTP round-trip. This is the schema lock for the SSE attachment
 * contract: the mapper's output is run through this schema directly, so a drift between the
 * mapper and the schema fails a test instead of surfacing at demo time.
 *
 * ECS-first writer contract:
 * - `entities` are `{ field, value }` pairs using allowlisted ECS entity fields.
 * - `alerts` carry both `alert_id` and the concrete alerts index (no client inventing).
 * - `events` carry `event_id` plus the concrete source index.
 * - `security_knowledge_indicators` are threat-intel taxonomy labels only
 *   (not Discover IOCs). Prefer writing IOCs onto threat reports
 *   (`extracted.iocs` / `threat.indicator.*`); do not invent logs-* field
 *   mappings from `type`.
 */
const entityRefSchema = lazySchema(() =>
  z.object({
    field: z.enum(ATTACHMENT_ENTITY_FIELDS),
    value: z.string().min(1).max(2048),
    // Where the hunt saw this entity. Absent means unknown (an older attachment, or a
    // source breakdown that was cut off), not local.
    local: z.boolean().optional(),
    remote_clusters: z.array(z.string().min(1).max(255)).max(20).optional(),
  })
);

const alertRefSchema = lazySchema(() =>
  z.object({
    // Trimmed before the bound: a whitespace-only id renders a blank chip and builds a
    // redirect for an empty document id.
    alert_id: z.string().trim().min(1).max(512),
    index: z.string().min(1).max(256),
    // Datetime-validated like the event/timeline timestamps: this value becomes the alert
    // redirect's absolute time range, and a non-date string keeps the alert from loading.
    timestamp: isoDatetimeSchema.optional(),
  })
);

const eventRefSchema = lazySchema(() =>
  z.object({
    event_id: z.string().trim().min(1).max(512),
    source_index: z
      .string()
      .min(1)
      .max(256)
      .refine(isAllowedEventSourceIndex, { message: EVENT_SOURCE_INDEX_ERROR })
      .describe(
        "Concrete backing index from the hit's _index (for data streams, the .ds-... name), not the data stream or alias name"
      ),
    timestamp: isoDatetimeSchema.optional(),
    host: z.string().min(1).max(512).optional(),
    user: z.string().min(1).max(512).optional(),
    fields: huntEvidenceFieldsSchema.optional(),
    matched: z
      .object({
        ioc: HuntIoc.optional(),
        iocs: z.array(matchedIocRefSchema).max(10).optional(),
        technique_id: z.string().min(1).max(32).optional(),
        field: z.string().min(1).max(128),
        /** Id of the detection this event belongs to. */
        detection: z.string().min(1).max(256).optional(),
      })
      .optional(),
  })
);

const securityKnowledgeIndicatorSchema = lazySchema(() =>
  z
    .object({
      type: z.enum(['technology', 'threat', 'risk', 'technique', 'ioc']),
      value: z.string().min(1).max(2048),
      confidence: z.number().min(0).max(1).optional(),
      technique_id: z.string().min(1).max(32).optional(),
      ioc: HuntIoc.optional(),
    })
    .superRefine((indicator, ctx) => {
      if (indicator.type === 'technique' && !indicator.technique_id) {
        ctx.addIssue({
          code: 'custom',
          message: 'technique_id is required when type is "technique"',
          path: ['technique_id'],
        });
      }
      if (indicator.type === 'ioc' && !indicator.ioc) {
        ctx.addIssue({
          code: 'custom',
          message: 'ioc is required when type is "ioc"',
          path: ['ioc'],
        });
      }
    })
);

const timelineEntrySchema = lazySchema(() =>
  z.object({
    at: isoDatetimeSchema,
    what: z.string().min(1).max(2000),
  })
);

const evidenceItemSchema = lazySchema(() => z.string().min(1).max(2000));

/** Cap serialized actionInput so arbitrary JSON values cannot grow without limit. */
const ACTION_INPUT_MAX_SERIALIZED_BYTES = 32_768;

const serializedActionInputByteLength = (input: Record<string, unknown>): number =>
  new TextEncoder().encode(JSON.stringify(input)).byteLength;

const mapsToProposalSchema = lazySchema(() =>
  z
    .object({
      category: z.string().min(1).max(256).optional(),
      impact: z.string().min(1).max(2000).optional(),
      confidence: z.number().min(0).max(1).optional(),
      actionWorkflowId: z.string().min(1).max(512).optional(),
      // Workflow input values are arbitrary JSON. Bound both key count and serialized
      // size so a hostile payload cannot grow without limit.
      actionInput: z
        .record(z.string().max(256), z.unknown())
        .refine((input) => Object.keys(input).length <= 50, {
          message: 'actionInput accepts at most 50 keys',
        })
        .refine(
          (input) => {
            try {
              return serializedActionInputByteLength(input) <= ACTION_INPUT_MAX_SERIALIZED_BYTES;
            } catch {
              return false;
            }
          },
          {
            message: `actionInput serialized size must be at most ${ACTION_INPUT_MAX_SERIALIZED_BYTES} bytes`,
          }
        )
        .optional(),
      manual_remediation: z.array(z.string().min(1).max(2000)).max(50).optional(),
    })
    .optional()
);

/**
 * Hunt-owned Significant Security Event payload: the finding a watch surfaces when its
 * hunt confirms a hit, plus the context needed to render and act on it without a live fetch.
 *
 * Writes only. Read an already-persisted attachment through
 * {@link significantSecurityEventAttachmentReadSchema} instead: the two have the same
 * inferred type, so nothing here will stop this one parsing a stored payload, it will just
 * silently drop anything written before a field was renamed.
 */
export const significantSecurityEventAttachmentDataSchema = lazySchema(() =>
  alertZeroAttachmentDataSchema.extend({
    title: z.string().trim().min(1).max(512),
    /**
     * Hit-centric headline. Optional so old stored payloads still parse; the reader
     * adapter derives it when absent. Never the report id.
     */
    summary: z.string().trim().min(1).max(512).optional(),
    /** Graded basis for the hit. Optional on old payloads; adapter classifies. */
    basis: z.enum(SSE_BASIS_LEVELS).optional(),
    severity: z.enum(SEVERITY_LEVELS),
    confidence: z.number().min(0).max(1),
    status: z.enum(['open', 'investigating', 'resolved', 'false_positive']),
    source_watch: z.string().min(1).max(256),
    capability: z.string().min(1).max(256),
    run_id: z.string().min(1).max(256),
    // Trimmed like `title`: a whitespace-only id passes `min(1)` but renders blank provenance
    // and builds a threat-report lookup for an empty id. 512 is the report id length the hunt
    // routes accept and `threat_attachment_schema` stores; a shorter cap here would reject an
    // attachment for a report the hunt was legitimately asked to run, and truncating to fit
    // would store an id that resolves to nothing.
    report_id: z.string().trim().min(1).max(512),
    /**
     * Set only when this entry is scoped to a technique this run corroborated (the
     * `techniqueId` the mapper built the entry for). Absent on the report-scoped fallback
     * entry, whose `security_knowledge_indicators` can list every proposed technique
     * without any of them having been individually confirmed. Packaging reads this to
     * tell "confirmed for this technique" apart from "report-wide context that happens
     * to mention this technique".
     */
    corroborated_technique_id: z.string().min(1).max(32).optional(),
    /**
     * Set only on a "Needs review" entry: the technique whose Behavior Hunt query matched rows
     * that nothing ties to the report. Never set beside `corroborated_technique_id`.
     */
    unconfirmed_technique_id: z.string().min(1).max(32).optional(),
    security_knowledge_indicators: z.array(securityKnowledgeIndicatorSchema).max(50),
    entities: z.array(entityRefSchema).max(50),
    alerts: z.array(alertRefSchema).max(50).optional(),
    events: z.array(eventRefSchema).max(50).optional(),
    /** Hit-centric detections (IOCs and behaviors that matched). Adapter derives when absent. */
    detections: z.array(detectionSchema).max(30).optional(),
    // Legacy: new payloads omit it (event and alert refs carry the same evidence). Optional
    // without a default so validation never writes an empty array back.
    timeline: z.array(timelineEntrySchema).max(50).optional(),
    hypothesis_tested: z.string().min(1).max(4000),
    hunt_result: huntResultSchema.optional(),
    evidence_for: z.array(evidenceItemSchema).max(50),
    evidence_against: z.array(evidenceItemSchema).max(50),
    maps_to_proposal: mapsToProposalSchema,
    // Optional: the hunt mapper still writes it, other producers may not. Print only when present.
    evaluation_record_ref: z.string().min(1).max(512).optional(),
    truncated: z.boolean().optional(),
    truncated_original_count: z.number().int().min(0).optional(),
    report_revision: z.string().min(1).max(256).optional(),
  })
);

export type SignificantSecurityEventAttachmentData = z.infer<
  typeof significantSecurityEventAttachmentDataSchema
>;

const isRecord = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null && !Array.isArray(value);

/**
 * Pre-rename keys for the same two values; see the behavior schema for the current names. An
 * `unlinked_match` that does not parse is dropped: it is detail on a match `execution` already
 * records, so losing it must not lose the finding.
 */
const migrateBehavior = (value: unknown): unknown => {
  if (!isRecord(value)) {
    return value;
  }
  const {
    rule_name: ruleName,
    proposed_esql_rule: proposedEsqlRule,
    unlinked_match: unlinkedMatch,
    ...rest
  } = value;
  return {
    ...rest,
    ...(rest.title === undefined && ruleName !== undefined ? { title: ruleName } : {}),
    ...(rest.validated_esql === undefined && proposedEsqlRule !== undefined
      ? { validated_esql: proposedEsqlRule }
      : {}),
    ...(HuntUnlinkedMatch.safeParse(unlinkedMatch).success
      ? { unlinked_match: unlinkedMatch }
      : {}),
  };
};

const migrateArray = (value: unknown, migrate: (entry: unknown) => unknown): unknown =>
  Array.isArray(value) ? value.map(migrate) : value;

/**
 * Brings a persisted payload onto the current key names before validation. Only the shapes
 * that were renamed or gained a required field, and a behavior's `unlinked_match`, are touched;
 * everything else passes through, so an attachment this build genuinely cannot read still fails
 * rather than being quietly patched.
 */
const migratePersistedAttachment = (value: unknown): unknown => {
  if (!isRecord(value) || !isRecord(value.hunt_result)) {
    return value;
  }
  const huntResult = value.hunt_result;
  const { tier2 } = huntResult;
  return {
    ...value,
    hunt_result: {
      ...huntResult,
      ...(isRecord(tier2)
        ? { tier2: { ...tier2, behaviors: migrateArray(tier2.behaviors, migrateBehavior) } }
        : {}),
    },
  };
};

/**
 * Read path only: writes stay strict on {@link significantSecurityEventAttachmentDataSchema},
 * because the mapper has no reason to emit a retired key. Every reader of a *persisted*
 * attachment uses this instead, since the schema's own parse failure mode is to skip the
 * attachment -- so a payload written before a rename would drop out of packaging's current-run
 * state and render as an empty card, rather than surfacing as an error anyone could act on.
 */
export const significantSecurityEventAttachmentReadSchema = lazySchema(() =>
  z.preprocess(migratePersistedAttachment, significantSecurityEventAttachmentDataSchema)
);

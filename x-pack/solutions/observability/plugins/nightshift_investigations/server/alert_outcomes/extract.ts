/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { BoundInferenceClient, ToolSchema } from '@kbn/inference-common';
import { z } from '@kbn/zod/v4';
import type { InvestigationToolCall } from '../decision_trees/accessed_trees';
import { renderToolCalls } from '../wiki/optimize';
import {
  ALERT_OUTCOME_SOURCES,
  identityProposalSchema,
  LOCAL_CONNECTOR_ID,
  MAX_METADATA_KEY_LENGTH,
  MAX_METADATA_KEYS,
  MAX_METADATA_VALUE_LENGTH,
  type IdentityProposal,
} from './types';

const MAX_POST_CHARS = 8_000;
const MAX_EXTRA_IDENTIFIERS = 8;

/** Non-secret connector metadata: enough to match a link's host to the connector that reaches it. */
export interface ConnectorMetadata {
  id: string;
  name: string;
  type: string;
  /** Hostname (and port, when non-default) of an Elasticsearch connector; never userinfo or path. */
  host?: string;
}

export interface ExtractionInput {
  postText: string;
  postPermalink?: string;
  postReceivedAt: string;
  connectors: ConnectorMetadata[];
  toolCalls: InvestigationToolCall[];
}

export const EXTRACTION_SYSTEM_PROMPT = `You identify the single monitoring alert that a message reports, so a deterministic checker can later read whether that alert recovered.

You get the message that started an investigation (often a Slack post from an alerting tool), the connectors assigned to this investigation agent (id, name, type and, for Elasticsearch connectors, the cluster host), and the tool calls the investigator made, with their results.

Rules:
- Copy identifiers verbatim from the message, its links, or tool results. Never invent, complete, or reformat an identifier. Leave a field empty ("") or omit it when you did not see it — never write placeholder text like "<UNKNOWN>", "unknown", or "N/A".
- source: "elastic" for a Kibana alerting rule or alert (links to /app/observability/alerts, /app/management/insightsAndAlerting/triggersActions/rule/<id>, or kibana.alert.* fields). Use the tool's name for other alerting tools (pagerduty, servicenow, grafana, datadog, newrelic, rootly, alertmanager, opsgenie), "other" for a tool not listed, and "unknown" when the message does not come from an alerting tool.
- connector_id: for an elastic alert, the id of the Elasticsearch connector that reaches the cluster holding the alert: match the link's deployment host to the connector host or name (Elastic Cloud Kibana and Elasticsearch hosts share the deployment alias, for example "prod.kb.us-east-1.aws.elastic.cloud" and "prod.es.us-east-1.aws.elastic.cloud"). If multiple Elasticsearch connectors share the same cluster host, pick any one of them, preferring one used in the investigator's tool calls. Use "${LOCAL_CONNECTOR_ID}" when the investigator found the alert in this deployment's own .alerts-* indices. Leave it empty when no connector clearly matches.
- alert_id: the alert's unique id (for Elastic: kibana.alert.uuid from an /app/observability/alerts/<uuid> link or a tool result; for other tools: the incident or alert id).
- rule_id: the rule or monitor id (for Elastic: kibana.alert.rule.uuid from a /rule/<id> link or tool result).
- instance_key: the alert instance or group-by key (for Elastic: kibana.alert.instance.id, or the explicit group-by value named in the alert such as region, host, pod, or service). Only when clearly stated for the alert.
- extra_identifiers: optional short key/value pairs for additional provider-specific identifiers (such as monitor_id, incident_id, fingerprint, or alert_name). Do not copy prose or long excerpts.
- If the message reports that an alert recovered or resolved rather than fired, still identify it.`;

/** Empty strings stand for unknown, since tool schemas cannot express nullable fields. */
const OUTPUT_SCHEMA = {
  type: 'object',
  properties: {
    source: { type: 'string', enum: [...ALERT_OUTCOME_SOURCES] },
    connector_id: { type: 'string', description: 'Leave empty ("") or omit when unknown.' },
    alert_id: { type: 'string', description: 'Leave empty ("") or omit when unknown.' },
    rule_id: { type: 'string', description: 'Leave empty ("") or omit when unknown.' },
    instance_key: { type: 'string', description: 'Leave empty ("") or omit when unknown.' },
    extra_identifiers: {
      type: 'array',
      description: 'Optional provider-specific key/value identifiers.',
      items: {
        type: 'object',
        properties: {
          key: { type: 'string' },
          value: { type: 'string' },
        },
        required: ['key', 'value'],
      },
    },
  },
  required: ['source'],
} as const satisfies ToolSchema;

const truncate = (text: string, max: number) =>
  text.length > max ? `${text.slice(0, max - 1)}…` : text;

export const renderExtractionInput = ({
  postText,
  postPermalink,
  postReceivedAt,
  connectors,
  toolCalls,
}: ExtractionInput): string =>
  [
    `Message received at ${postReceivedAt}${postPermalink ? ` (${postPermalink})` : ''}:`,
    '<message>',
    truncate(postText, MAX_POST_CHARS),
    '</message>',
    '',
    'Connectors:',
    connectors.length > 0
      ? connectors
          .map(
            ({ id, name, type, host }) =>
              `- id=${id} type=${type} name=${JSON.stringify(name)}${host ? ` host=${host}` : ''}`
          )
          .join('\n')
      : '(none)',
    '',
    "Investigator's tool calls:",
    renderToolCalls(toolCalls),
  ].join('\n');

const BRACKETED_PLACEHOLDER_RE =
  /^<\s*(unknown|none|null|empty|n\/a|missing|not[_\s-]?found|unspecified)\s*>$/i;
const BARE_ID_PLACEHOLDER_RE = /^(unknown|none|null|n\/a|na|missing|unspecified)$/i;

const emptyToNull = (value: unknown, { rejectBarePlaceholder = false } = {}): string | null => {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || BRACKETED_PLACEHOLDER_RE.test(trimmed)) return null;
  if (rejectBarePlaceholder && BARE_ID_PLACEHOLDER_RE.test(trimmed)) return null;
  return trimmed;
};

const normalizeMetadata = (raw: Record<string, unknown>): Record<string, string> => {
  const metadata: Record<string, string> = {};
  const put = (key: string, value: string | null) => {
    if (!value || Object.keys(metadata).length >= MAX_METADATA_KEYS) return;
    const cleanKey = key.trim().slice(0, MAX_METADATA_KEY_LENGTH);
    if (!cleanKey) return;
    metadata[cleanKey] = truncate(value, MAX_METADATA_VALUE_LENGTH);
  };

  put('alert_id', emptyToNull(raw.alert_id, { rejectBarePlaceholder: true }));
  put('rule_id', emptyToNull(raw.rule_id, { rejectBarePlaceholder: true }));
  put('instance_key', emptyToNull(raw.instance_key));

  if (Array.isArray(raw.extra_identifiers)) {
    for (const entry of raw.extra_identifiers.slice(0, MAX_EXTRA_IDENTIFIERS)) {
      if (!entry || typeof entry !== 'object') continue;
      const { key, value } = entry as { key?: unknown; value?: unknown };
      if (typeof key !== 'string') continue;
      const cleanKey = key.trim();
      if (!cleanKey || cleanKey in metadata) continue;
      put(cleanKey, emptyToNull(value));
    }
  }

  return metadata;
};

/** Normalizes the model's output; throws when it does not match the proposal schema. */
export const parseIdentityProposal = (output: unknown): IdentityProposal => {
  const raw = (output ?? {}) as Record<string, unknown>;
  const parsed = identityProposalSchema.safeParse({
    source: raw.source,
    connector_id: emptyToNull(raw.connector_id, { rejectBarePlaceholder: true }),
    identifying_metadata: normalizeMetadata(raw),
  });
  if (!parsed.success) {
    throw new Error(`Invalid identity proposal: ${z.prettifyError(parsed.error)}`);
  }
  return parsed.data;
};

/** Proposes the alert's identity. The proposal is only a guess until an adapter verifies it. */
export const extractIdentityProposal = async ({
  inferenceClient,
  input,
  abortSignal,
}: {
  inferenceClient: BoundInferenceClient;
  input: ExtractionInput;
  abortSignal?: AbortSignal;
}): Promise<IdentityProposal> => {
  const response = await inferenceClient.output({
    id: 'nightshift_alert_outcome_identity',
    system: EXTRACTION_SYSTEM_PROMPT,
    input: renderExtractionInput(input),
    schema: OUTPUT_SCHEMA,
    abortSignal,
  });
  return parseIdentityProposal(response.output);
};

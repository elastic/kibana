/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { firstValueFrom, toArray } from 'rxjs';
import type { KibanaRequest, Logger } from '@kbn/core/server';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import {
  AgentExecutionMode,
  CONVERSATION_TITLE_MAX_LENGTH,
  ConversationAccessControlMode,
  agentBuilderDefaultAgentId,
  isRoundCompleteEvent,
} from '@kbn/agent-builder-common';
import { platformCoreTools } from '@kbn/agent-builder-common/tools';
import {
  NIGHTSHIFT_USAGE_PARENT_ID,
  NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
  NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
  createSourceRequestSchema,
  type NightshiftSource,
} from '@kbn/nightshift-shared';
import { getFromSources, hasSameEsql } from '@kbn/streams-schema';
import { timeoutSignal } from '@kbn/std';
import { lazySchema, z } from '@kbn/zod/v4';

const DISCOVERY_MAX_DURATION_MS = 5 * 60 * 1000;

/** More sources than this is a catalog nobody reads; the agent is told to stay under it. */
export const MAX_DISCOVERED_SOURCES = 20;

/** Telemetry id of the discovery run, next to the other Nightshift steps. */
export const NIGHTSHIFT_SETUP_USAGE_ID = 'nightshift-setup-source-discovery';

export class InvalidAgentAnswerError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'InvalidAgentAnswerError';
  }
}

export interface ProposedSource {
  title: string;
  description?: string;
  tags: string[];
  esql: string;
}

/**
 * The agent's whole instruction set for the run. It replaces the instructions of the default agent,
 * so nothing else steers it. The agent only reads and proposes: sources are created by the setup
 * after it checks each proposal, because the source tools ask the user to confirm every write and a
 * background run has nobody to ask.
 */
export const NIGHTSHIFT_SOURCE_DISCOVERY_INSTRUCTIONS = `You find the data a Nightshift space should watch and propose it as Nightshift sources. A source is a named ES|QL query that Knowledge Indicators, detections and significant events are generated from. You only read and propose. You never create anything.

How to work:
1. Call platform.core.list_indices with a broad pattern to see what data exists.
2. Group the indices into families: indices whose names differ only by a date, a rollover number or a namespace belong to one family. One source per family, never one per index.
3. Call platform.core.get_index_mapping on one index of each family you are not sure about. Keep only families whose mapping has a @timestamp field: a source without one is refused.
4. Write one query per family: "FROM <pattern>" where the pattern ends in a wildcard in place of the date or rollover number, for example "FROM kbn-data-forge-fake_stack.nginx_proxy-*". Only use a WHERE filter when one family mixes unrelated kinds of data.

Never propose:
- System or internal indices: any name that starts with a dot, any name that contains "nightshift", and Elasticsearch or Kibana internals such as audit, monitoring or metering data.
- Sources that repeat an existing one. The existing sources are in the request. A family already matched by an existing query, including a broad one such as "FROM logs*" for log indices, is covered.
- Families whose indices are empty or hold only test or placeholder documents.
- More than ${MAX_DISCOVERED_SOURCES} sources. Keep the ones that carry the most operational signal: application and infrastructure logs, traces, metrics, uptime checks, security and audit events of the monitored systems, in that order.

Answer with one JSON object and nothing else, no prose, no code fence:
{"sources":[{"title":"Data Forge Nginx Proxy","description":"Nginx proxy access logs of the Data Forge fake stack.","tags":["data-forge","logs"],"esql":"FROM kbn-data-forge-fake_stack.nginx_proxy-*"}]}
"title" is a short human-readable name. "description" is one sentence on what the data holds. "tags" holds up to 5 short lowercase labels. If there is nothing to propose, answer {"sources":[]}.`;

export const buildDiscoveryMessage = (
  existing: ReadonlyArray<Pick<NightshiftSource, 'title' | 'esql'>>
) =>
  [
    'Find the data sources of this space that Nightshift should watch and propose them as sources.',
    existing.length > 0
      ? `Existing sources, which you must not repeat:\n${existing
          .map(({ title, esql }) => `- ${title}: ${esql}`)
          .join('\n')}`
      : 'The space has no sources yet.',
  ].join('\n\n');

const proposalsSchema = lazySchema(() =>
  z.object({
    sources: z.array(z.unknown()).max(200),
  })
);

/** Reads the JSON object out of the agent's answer, tolerating a code fence or a leading sentence. */
const extractJsonObject = (text: string): unknown => {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start === -1 || end <= start) {
    throw new InvalidAgentAnswerError('The agent did not answer with a JSON object.');
  }
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    throw new InvalidAgentAnswerError('The agent answered with JSON that could not be read.');
  }
};

export interface ParsedProposals {
  proposals: ProposedSource[];
  /** Entries of the answer that are not a usable source, with the reason. */
  invalid: Array<{ title: string; reason: string }>;
}

/** Index patterns a source must never read: internal indices and Nightshift's own. */
export const isExcludedIndexPattern = (pattern: string): boolean => {
  const name = pattern.trim().replace(/^<|>$/g, '').toLowerCase();
  return name.startsWith('.') || name.startsWith('-') || name.includes('nightshift');
};

export const parseProposedSources = (answer: string): ParsedProposals => {
  const parsed = proposalsSchema.safeParse(extractJsonObject(answer));
  if (!parsed.success) {
    throw new InvalidAgentAnswerError('The agent answer has no "sources" list.');
  }
  const proposals: ProposedSource[] = [];
  const invalid: ParsedProposals['invalid'] = [];
  for (const entry of parsed.data.sources) {
    const title =
      typeof entry === 'object' && entry !== null && 'title' in entry ? String(entry.title) : '';
    const source = createSourceRequestSchema.safeParse(entry);
    if (!source.success) {
      invalid.push({ title, reason: source.error.issues[0]?.message ?? 'Not a valid source.' });
      continue;
    }
    const { esql, description, tags } = source.data;
    const indices = getFromSources(esql);
    if (indices.length === 0) {
      invalid.push({ title: source.data.title, reason: 'The query has no FROM clause.' });
    } else if (indices.some(isExcludedIndexPattern)) {
      invalid.push({
        title: source.data.title,
        reason: 'The query reads a system or Nightshift index.',
      });
    } else {
      proposals.push({ title: source.data.title, description, tags, esql });
    }
  }
  return { proposals: proposals.slice(0, MAX_DISCOVERED_SOURCES), invalid };
};

/** Drops proposals the space already covers, and repeats inside the proposals themselves. */
export const dropDuplicateProposals = (
  proposals: readonly ProposedSource[],
  existing: ReadonlyArray<Pick<NightshiftSource, 'esql' | 'title'>>
): { fresh: ProposedSource[]; duplicateCount: number } => {
  const known = existing.map(({ esql }) => esql);
  const knownTitles = new Set(existing.map(({ title }) => title.trim().toLowerCase()));
  const fresh: ProposedSource[] = [];
  for (const proposal of proposals) {
    const repeats =
      known.some((esql) => hasSameEsql(esql, proposal.esql)) ||
      knownTitles.has(proposal.title.trim().toLowerCase());
    if (!repeats) {
      fresh.push(proposal);
      known.push(proposal.esql);
      knownTitles.add(proposal.title.trim().toLowerCase());
    }
  }
  return { fresh, duplicateCount: proposals.length - fresh.length };
};

export interface RunSourceDiscoveryOptions {
  agentBuilder: AgentBuilderPluginStart;
  request: KibanaRequest;
  connectorId: string;
  existingSources: ReadonlyArray<Pick<NightshiftSource, 'title' | 'esql'>>;
  interactionId: string;
  signal?: AbortSignal;
  logger: Logger;
}

/**
 * Runs the default Agent Builder agent with a read-only tool set and a discovery prompt, and
 * returns its answer text. The conversation is stored and public, so the run can be read in Agent
 * Builder afterwards.
 */
export const runSourceDiscoveryAgent = async ({
  agentBuilder,
  request,
  connectorId,
  existingSources,
  interactionId,
  signal,
  logger,
}: RunSourceDiscoveryOptions): Promise<string> => {
  const conversationClient = await agentBuilder.conversations.getScopedClient({ request });
  const conversation = await conversationClient.create({
    agentId: agentBuilderDefaultAgentId,
    title: 'Nightshift setup: source discovery'.slice(0, CONVERSATION_TITLE_MAX_LENGTH),
    accessControl: { access_mode: ConversationAccessControlMode.Public },
  });

  const timeout = timeoutSignal(DISCOVERY_MAX_DURATION_MS);
  try {
    const { events$ } = await agentBuilder.execution.executeAgent({
      mode: AgentExecutionMode.conversation,
      request,
      abortSignal: signal ? AbortSignal.any([signal, timeout]) : timeout,
      useTaskManager: false,
      params: {
        agentId: agentBuilderDefaultAgentId,
        connectorId,
        conversationId: conversation.id,
        storeConversation: true,
        nextInput: { message: buildDiscoveryMessage(existingSources) },
        // Replaces, not extends, the default agent: no skills, no write tools.
        configurationOverrides: {
          instructions: NIGHTSHIFT_SOURCE_DISCOVERY_INSTRUCTIONS,
          skill_ids: [],
          enable_elastic_capabilities: false,
          tools: [
            {
              tool_ids: [platformCoreTools.listIndices, platformCoreTools.getIndexMapping],
            },
          ],
        },
        telemetryMetadata: {
          pluginId: NIGHTSHIFT_SETUP_USAGE_ID,
          aggregateBy: NIGHTSHIFT_USAGE_PARENT_ID,
          productSolution: NIGHTSHIFT_USAGE_PRODUCT_SOLUTION,
          productFeature: NIGHTSHIFT_USAGE_PRODUCT_FEATURE,
          interactionId,
        },
      },
    });
    const events = await firstValueFrom(events$.pipe(toArray()));
    const round = events.find(isRoundCompleteEvent);
    if (!round) {
      throw new InvalidAgentAnswerError('The agent run ended without an answer.');
    }
    logger.debug(`Source discovery agent finished conversation ${conversation.id}`);
    return round.data.round.response.message;
  } finally {
    timeout.dispose();
  }
};

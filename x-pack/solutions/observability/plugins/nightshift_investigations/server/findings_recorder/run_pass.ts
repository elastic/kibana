/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { omit } from 'lodash';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import { getEventActorDisplayName, type ConversationRoundStep } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { MessageRole, type Message, type ToolCall } from '@kbn/inference-common';
import {
  INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE,
  INVESTIGATION_TEMPLATE_ID,
} from '@kbn/agentic-investigations-plugin/common';
import type { Hypothesis, ImpactEntity } from '@kbn/agentic-investigations-plugin/common';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import { createOptimizeModel } from '../lib/create_optimize_model';
import { createInvestigationUsageTelemetry } from '../lib/investigation_usage_telemetry';
import type { PassGuard, RecorderMemory } from './coordinator';
import {
  buildRecorderMessages,
  clippedResultFiles,
  countTurns,
  toolNamesToDefine,
  STRUCTURED_OUTPUT_TOOL,
} from './messages';
import {
  FINDINGS_JSON_SCHEMA,
  LIVE_FINDINGS_JSON_SCHEMA,
  entityIdFor,
  findingsOutputSchema,
  limitFindings,
  type FindingsRecord,
} from './output_schema';
import { buildRecorderSystemPrompt } from './prompt';
import { withLocalElasticsearch, type LocalElasticsearch } from './local_elasticsearch';
import { causeAfterImpactRequest, findCauseAfterImpact } from './event_order';
import { RECORDER_MAX_TOOL_CALLS, RECORDER_MAX_TOOL_ROUNDS } from './constants';
import {
  RECORDER_READ_FILE_SCHEMA,
  RECORDER_READ_FILE_TOOL,
  type RecorderWorkspace,
} from './workspace_tools';

/** What the final pass needs from the proposals plugin: what is already proposed, and to propose. */
export interface RecorderProposals {
  /** The titles of the proposals the investigation already has, so a later round does not repeat them. */
  listTitles: (args: { request: KibanaRequest; conversationId: string }) => Promise<string[]>;
  propose: (args: {
    request: KibanaRequest;
    conversationId: string;
    proposal: { title: string; comment: string; impact?: string; confidence?: string };
  }) => Promise<void>;
}

export interface FindingsPassDeps {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getInference: () => InferenceServerStart | undefined;
  getSavedObjects: () => CoreStart['savedObjects'] | undefined;
  getUiSettings: () => CoreStart['uiSettings'] | undefined;
  getAgenticInvestigations: () => AgenticInvestigationsPluginStart | undefined;
  /**
   * A read-only view of the investigation's sandbox workspace, for the final pass. Absent or
   * resolving to `undefined` when there is no sandbox: the final pass then answers without files.
   */
  getProposals?: () => RecorderProposals | undefined;
  /** The Elasticsearch this Kibana runs against, so evidence can say which one it is and where. */
  getLocalElasticsearch?: () => LocalElasticsearch | undefined;
  getWorkspace?: (args: {
    request: KibanaRequest;
    conversationId: string;
    allowedConnectorIds: readonly string[];
  }) => Promise<RecorderWorkspace | undefined>;
  logger: Logger;
}

export interface FindingsPassParams {
  request: KibanaRequest;
  conversationId: string;
  steps: readonly ConversationRoundStep[];
  guard: PassGuard;
  /** The recorder's earlier answers for this investigation, and where to keep this one. */
  memory: RecorderMemory;
  /** The human message that started the investigation. */
  question?: string;
  /** Set on the final pass: the agent's own answer. Its presence makes the pass final. */
  answer?: string;
  /** The connector the investigation ran on, so the recorder uses the same model. */
  connectorId?: string;
  /** The connectors the investigator may use, so their credentials are redacted from file reads. */
  allowedConnectorIds?: readonly string[];
}

/** A malformed structured answer is the usual failure, so a pass asks again before giving up. */
const MAX_ATTEMPTS = 2;

const MISSING_EVIDENCE_REQUEST =
  'Some events have no data_source. Answer again with the same record, giving every event the data_source copied from the tool call that returned its data (system, query, and the API call as sent, without credentials). Only an event that rests on no data at all may go without.';

const eventsWithoutEvidence = (record: FindingsRecord): number =>
  (record.events ?? []).filter((event) => !event.data_source).length;

/** What is wrong with a record that is worth asking for again, as the request to send. */
const recordProblems = (record: FindingsRecord): string[] => {
  const causeAfterImpact = findCauseAfterImpact(record.events);
  return [
    ...(eventsWithoutEvidence(record) > 0 ? [MISSING_EVIDENCE_REQUEST] : []),
    ...(causeAfterImpact ? [causeAfterImpactRequest(causeAfterImpact)] : []),
  ];
};

type RecordEntity = NonNullable<FindingsRecord['impact_entities']>[number];

/**
 * The entities to store. An entity the record lists again keeps the id, type, links and evidence
 * already stored for it: the model sees entities by name, but a stored id can differ from its name (an
 * Entity Store id), and the id is what the UI opens the entity by. A write replaces the whole list.
 */
export const toImpactEntities = (
  entities: readonly RecordEntity[],
  stored: readonly ImpactEntity[]
): ImpactEntity[] => {
  const storedById = new Map(stored.map((entity) => [entity.id, entity]));
  const storedByName = new Map(
    stored.flatMap((entity) => (entity.name ? [[entity.name, entity] as const] : []))
  );
  return entities.map(({ name, type, evidence }) => {
    const known = storedById.get(entityIdFor(name)) ?? storedByName.get(name);
    const id = known?.id ?? entityIdFor(name);
    const kept = evidence ?? known?.evidence;
    const kind = type ?? known?.type;
    // The Knowledge Indicator and source links (`featureId`, `streamName`) are not the model's to
    // set, and a write replaces the list, so they are carried over from what is stored.
    return {
      ...(known?.featureId ? { featureId: known.featureId } : {}),
      ...(known?.streamName ? { streamName: known.streamName } : {}),
      id,
      name,
      ...(kind ? { type: kind } : {}),
      ...(kept ? { evidence: kept } : {}),
    };
  });
};

type RecordHypothesis = FindingsRecord['hypotheses'][number];

/**
 * The hypotheses to store, each keeping the evidence already stored for the same candidate when
 * the pass gave none. A write replaces the whole list, and a live pass does not carry evidence.
 */
export const withStoredEvidence = (
  hypotheses: readonly RecordHypothesis[],
  stored: readonly Hypothesis[]
): RecordHypothesis[] => {
  const evidenceByCandidate = new Map(
    stored.map(({ candidate, evidence }) => [candidate, evidence])
  );
  return hypotheses.map((hypothesis) => {
    if (hypothesis.evidence?.length) return hypothesis;
    const kept = evidenceByCandidate.get(hypothesis.candidate);
    return kept?.length ? { ...hypothesis, evidence: kept } : hypothesis;
  });
};

interface ConversationEventLike {
  type: string;
  data?: { severity?: string; previous_severity?: string };
  actor?: Parameters<typeof getEventActorDisplayName>[0];
}

interface ConversationLike {
  /** Set to the investigation template for an investigation. Ask mode has none. */
  template_id?: string;
  /** The rounds already finished. A run that starts with some is a follow-up. */
  rounds?: unknown[];
  events?: ConversationEventLike[];
  metadata?: { summary?: unknown; severity?: unknown; verdict?: unknown };
}

const readConversation = async (
  agentBuilder: AgentBuilderPluginStart,
  request: KibanaRequest,
  conversationId: string
): Promise<ConversationLike> => {
  try {
    const conversations = await agentBuilder.conversations.getScopedClient({ request });
    return ((await conversations.get(conversationId)) as ConversationLike) ?? {};
  } catch {
    return {};
  }
};

/** What a person changing the severity looks like to the recorder, one notice per change. */
const severityNotices = ({ events = [] }: ConversationLike): string[] =>
  events
    .filter(({ type }) => type === INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE)
    .map(
      ({ data, actor }) =>
        `${(actor && getEventActorDisplayName(actor)) ?? 'A user'} (a human) changed the ` +
        `investigation severity ${
          data?.previous_severity ? `from "${data.previous_severity}" ` : ''
        }to "${data?.severity}". Do not set the severity.`
    );

/**
 * The record already stored for the investigation, as an earlier answer of the recorder's own.
 * A follow-up round starts with none of the recorder's memory, and without this it would replace
 * the stored hypotheses with whatever the follow-up looked at. It lives only in the recorder's
 * conversation: nothing is added to the agent's.
 */
const storedRecord = async (
  agenticInvestigations: AgenticInvestigationsPluginStart,
  request: KibanaRequest,
  conversationId: string,
  conversation: ConversationLike,
  proposedTitles: readonly string[]
): Promise<Record<string, unknown> | undefined> => {
  try {
    const { hypotheses, impactSummary, impactEvidence, impactEntities } =
      await agenticInvestigations.getFindingsWriter(request).getFindings({ conversationId });
    const { summary, severity, verdict } = conversation.metadata ?? {};
    if (hypotheses.length === 0 && typeof summary !== 'string') return undefined;
    return {
      summary: typeof summary === 'string' && summary ? summary : '(none recorded yet)',
      ...(typeof verdict === 'string' && verdict ? { verdict } : {}),
      ...(typeof severity === 'string' && severity ? { severity } : {}),
      ...(impactSummary ? { impact_summary: impactSummary } : {}),
      ...(impactEvidence ? { impact_evidence: impactEvidence } : {}),
      // What is already proposed, so a follow-up does not propose it again.
      ...(proposedTitles.length
        ? {
            proposals: proposedTitles.map((title) => ({ title, comment: 'Already proposed.' })),
          }
        : {}),
      ...(impactEntities.length
        ? {
            impact_entities: impactEntities.map(({ id, name, type, evidence }) => ({
              name: name ?? id,
              ...(type ? { type } : {}),
              ...(evidence ? { evidence } : {}),
            })),
          }
        : {}),
      hypotheses: hypotheses.map(({ candidate, confidence, status, reason, evidence }) => ({
        candidate,
        confidence,
        status,
        ...(reason ? { reason } : {}),
        ...(evidence?.length ? { evidence } : {}),
      })),
    };
  } catch {
    return undefined;
  }
};

/**
 * One recorder pass: replays the agent's conversation to the model with its own earlier records
 * in it, asks for the updated record, and writes the result. Returns whether it wrote. Never
 * throws for a model or write failure; it logs and returns false, because the investigation must
 * not depend on it.
 */
export const runFindingsPass = async (
  deps: FindingsPassDeps,
  {
    request,
    conversationId,
    steps,
    guard,
    memory,
    question,
    answer,
    connectorId,
    allowedConnectorIds = [],
  }: FindingsPassParams
): Promise<boolean> => {
  const { logger } = deps;
  const final = answer !== undefined;
  const agentBuilder = deps.getAgentBuilder();
  const agenticInvestigations = deps.getAgenticInvestigations();
  if (!agentBuilder || !agenticInvestigations) return false;

  // The record belongs to an investigation. The agent can also be chatted with outside one (ask
  // mode, with no investigation template, and a conversation that may not be saved yet), where
  // there is nothing to write to, so the pass has no work and no warning to log.
  const conversation = await readConversation(agentBuilder, request, conversationId);
  if (conversation.template_id !== INVESTIGATION_TEMPLATE_ID) {
    logger.debug(`Findings recorder skipped ${conversationId}: not an investigation conversation`);
    return false;
  }

  let output: FindingsRecord | undefined;
  try {
    const model = await createOptimizeModel({
      request,
      roundConnectorId: connectorId,
      agentBuilder,
      inference: deps.getInference(),
      savedObjects: deps.getSavedObjects(),
      uiSettings: deps.getUiSettings(),
      telemetryMetadata: createInvestigationUsageTelemetry(conversationId),
      logger,
    });
    if (!model) return false;

    if (memory.turns().length === 0) {
      const proposedTitles = await deps
        .getProposals?.()
        ?.listTitles({ request, conversationId })
        .catch(() => []);
      const stored = await storedRecord(
        agenticInvestigations,
        request,
        conversationId,
        conversation,
        proposedTitles ?? []
      );
      if (stored) memory.remember({ atGroups: 0, final: false, answer: stored });
    }
    const notices = severityNotices(conversation);

    // The final pass can read the investigation's workspace. The round's long tool results are
    // written there first, so what the recorder is shown clipped can be read in full.
    const workspace = final
      ? await deps
          .getWorkspace?.({ request, conversationId, allowedConnectorIds })
          .catch((error) => {
            logger.warn(
              `Findings recorder has no workspace for ${conversationId}: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
            return undefined;
          })
      : undefined;
    const resultFiles = workspace ? clippedResultFiles(steps) : [];
    const resultsWritten =
      workspace && resultFiles.length > 0
        ? await workspace.writeResults(resultFiles).then(
            () => true,
            (error) => {
              logger.warn(
                `Findings recorder could not write tool results for ${conversationId}: ${
                  error instanceof Error ? error.message : String(error)
                }`
              );
              return false;
            }
          )
        : false;
    // The types other investigations have taught the catalog, so this map reuses them and any new
    // type it adds is classified once, properly.
    const catalog = await agenticInvestigations
      .getFindingsWriter(request)
      .getImpactMapCatalog()
      .catch(() => undefined);
    const buildMessages = (withFiles: boolean) =>
      buildRecorderMessages({
        question,
        steps,
        turns: memory.turns(),
        final,
        answer,
        notices,
        ...(withFiles && resultsWritten
          ? {
              resultPaths: new Map(resultFiles.map(({ toolCallId, path }) => [toolCallId, path])),
            }
          : {}),
      });
    const messages = buildMessages(Boolean(workspace));

    // The agent's tool calls are replayed as they happened, so each tool needs a definition for
    // the provider to accept them. The list is fixed so the cached prefix survives from one pass
    // to the next. The recorder never calls them: only the answer tool is forced.
    const replayed = Object.fromEntries(
      toolNamesToDefine(messages).map((name) => [
        name,
        {
          description: 'Called earlier in this conversation.',
          schema: { type: 'object', properties: {} },
        },
      ])
    );
    const answerTool = {
      [STRUCTURED_OUTPUT_TOOL]: {
        // A description that says what the answer is. With the generic one ("respond in structured
        // data") Claude Sonnet 5.5 returned nothing at all to a live pass, every time.
        description: final
          ? 'Record the final findings of the investigation: summary, verdict, severity, impact, evidence and hypotheses.'
          : 'Record the summary and the hypotheses of the investigation so far.',
        // While the investigation runs the record is only the summary and the hypotheses.
        schema: final ? FINDINGS_JSON_SCHEMA : LIVE_FINDINGS_JSON_SCHEMA,
      },
    };
    const tools = { ...replayed, ...answerTool };
    const toolsWithFiles = {
      ...tools,
      [RECORDER_READ_FILE_TOOL]: {
        description:
          "Reads a file in the investigation's workspace. Use it for the full output of a tool result that was clipped.",
        schema: RECORDER_READ_FILE_SCHEMA,
      },
    };

    interface ModelCall {
      toolCallId: string;
      function: { name: string; arguments: unknown };
    }
    // Where a pass spends its time is the first thing to know when it does not finish: each model
    // call and each file read says how long it took, and how it ended.
    const passStartedAt = Date.now();
    const seconds = (since: number) => Math.round((Date.now() - since) / 100) / 10;
    const kind = final ? 'final' : 'live';
    let modelCalls = 0;
    const ask = async (
      conversationMessages: Message[],
      toolDefinitions: Record<string, unknown>,
      toolChoice: unknown,
      withFiles: boolean
    ) => {
      const startedAt = Date.now();
      const callNumber = ++modelCalls;
      try {
        const response = await askModel(
          conversationMessages,
          toolDefinitions,
          toolChoice,
          withFiles
        );
        logger.info(
          `Findings recorder ${kind} pass for ${conversationId}: model call ${callNumber}${
            withFiles ? ' (may read files)' : ''
          } took ${seconds(startedAt)}s, ${response.toolCalls?.length ?? 0} tool call(s), ${seconds(
            passStartedAt
          )}s into the pass`
        );
        return response;
      } catch (error) {
        logger.warn(
          `Findings recorder ${kind} pass for ${conversationId}: model call ${callNumber} failed after ${seconds(
            startedAt
          )}s (${seconds(passStartedAt)}s into the pass): ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        throw error;
      }
    };
    const askModel = async (
      conversationMessages: Message[],
      toolDefinitions: Record<string, unknown>,
      toolChoice: unknown,
      withFiles: boolean
    ) =>
      (await model.inferenceClient.chatComplete({
        system: buildRecorderSystemPrompt({ final, files: withFiles, catalog }),
        messages: conversationMessages,
        tools: toolDefinitions as never,
        toolChoice: toolChoice as never,
        // The conversation only grows at the end, so ask for the prefix to be cached, as the
        // agent's own calls do: a retry or the next pass then reads most of it back.
        cacheControl: { type: 'ephemeral', ttl: '5m' },
        sessionId: conversationId,
        abortSignal: guard.signal,
      })) as unknown as { content?: string | null; toolCalls?: ModelCall[] };

    const parseRecord = (raw: unknown, label: string): FindingsRecord | undefined => {
      const parsed = findingsOutputSchema.safeParse(raw);
      if (parsed.success) {
        const limited = limitFindings(
          parsed.data,
          new Set(catalog?.entity_types.map(({ id }) => id)),
          new Map(catalog?.entity_types.map((type) => [type.id, type]))
        );
        return limited.events
          ? {
              ...limited,
              events: withLocalElasticsearch(limited.events, deps.getLocalElasticsearch?.()),
            }
          : limited;
      }
      logger.warn(
        `Findings recorder returned an invalid record (${label}): ${parsed.error.message}`
      );
      return undefined;
    };

    const readFile = async (call: ModelCall, ws: RecorderWorkspace): Promise<string> => {
      if (call.function.name !== RECORDER_READ_FILE_TOOL) {
        return `Error: ${call.function.name} is not available here. Answer with ${STRUCTURED_OUTPUT_TOOL}.`;
      }
      const args = (call.function.arguments ?? {}) as Record<string, unknown>;
      const startedAt = Date.now();
      try {
        const content = await ws.readFile({
          path: String(args.path ?? ''),
          offset: typeof args.offset === 'number' ? args.offset : undefined,
          length: typeof args.length === 'number' ? args.length : undefined,
        });
        logger.info(
          `Findings recorder ${kind} pass for ${conversationId}: read ${String(
            args.path ?? ''
          )} in ${seconds(startedAt)}s`
        );
        return content;
      } catch (error) {
        logger.warn(
          `Findings recorder ${kind} pass for ${conversationId}: reading ${String(
            args.path ?? ''
          )} failed after ${seconds(startedAt)}s: ${
            error instanceof Error ? error.message : String(error)
          }`
        );
        return `Error: ${error instanceof Error ? error.message : String(error)}`;
      }
    };

    /**
     * The final pass with files: the model may read files, then it answers with the answer tool,
     * as every pass does. Returns nothing when it never answers, so the caller falls back to a
     * single call without files.
     */
    const readThenAnswer = async (ws: RecorderWorkspace): Promise<FindingsRecord | undefined> => {
      const conversationSoFar: Message[] = [...messages];
      let reads = 0;
      for (let round = 1; round <= RECORDER_MAX_TOOL_ROUNDS && !guard.signal.aborted; round++) {
        const mustAnswer = round === RECORDER_MAX_TOOL_ROUNDS || reads >= RECORDER_MAX_TOOL_CALLS;
        const response = await ask(
          conversationSoFar,
          toolsWithFiles,
          mustAnswer ? { function: STRUCTURED_OUTPUT_TOOL } : 'auto',
          true
        );
        const calls = response.toolCalls ?? [];
        const answerCall = calls.find((call) => call.function.name === STRUCTURED_OUTPUT_TOOL);
        if (answerCall) {
          return parseRecord(answerCall.function.arguments, `with files, round ${round}`);
        }
        if (calls.length === 0) return undefined;
        conversationSoFar.push({
          role: MessageRole.Assistant,
          content: response.content ?? null,
          toolCalls: calls as unknown as ToolCall[],
        });
        for (const call of calls) {
          reads++;
          conversationSoFar.push({
            role: MessageRole.Tool,
            name: call.function.name,
            toolCallId: call.toolCallId,
            response:
              reads > RECORDER_MAX_TOOL_CALLS
                ? `Error: no more files can be read. Answer with ${STRUCTURED_OUTPUT_TOOL} now.`
                : await readFile(call, ws),
          });
        }
      }
      return undefined;
    };

    logger.info(
      `Findings recorder ${kind} pass for ${conversationId} started: ${
        workspace ? 'with workspace files' : 'without workspace files'
      }`
    );
    if (workspace) {
      try {
        output = await readThenAnswer(workspace);
      } catch (error) {
        if (!guard.signal.aborted) {
          logger.warn(
            `Findings recorder could not read files for ${conversationId}, answering without them: ${
              error instanceof Error ? error.message : String(error)
            }`
          );
        }
      }
    }

    // One call, forced to answer. This is every live pass, and the final pass when it has no
    // files or could not use them. The replay carries no file paths it could not follow.
    const plainMessages = workspace ? buildMessages(false) : messages;
    // A record whose events lack evidence, or put the root cause after the customer impact, is asked
    // for again, once; if the model still gets it wrong, the record is saved anyway (events show
    // that no source was recorded).
    let flawed: FindingsRecord | undefined;
    let retryRequest: string | undefined;
    for (let attempt = 1; attempt <= MAX_ATTEMPTS && !output && !guard.signal.aborted; attempt++) {
      try {
        const response = await ask(
          flawed && retryRequest
            ? [...plainMessages, { role: MessageRole.User, content: retryRequest }]
            : plainMessages,
          tools,
          { function: STRUCTURED_OUTPUT_TOOL },
          false
        );
        const call = response.toolCalls?.find((c) => c.function.name === STRUCTURED_OUTPUT_TOOL);
        const candidate = parseRecord(call?.function.arguments, `attempt ${attempt}`);
        const problems = candidate ? recordProblems(candidate) : [];
        if (candidate && problems.length > 0) {
          flawed = candidate;
          retryRequest = problems.join(' ');
          if (attempt === MAX_ATTEMPTS) {
            logger.warn(
              `Findings recorder for ${conversationId} kept a record with problems: ${retryRequest}`
            );
            output = candidate;
          }
        } else {
          output = candidate;
        }
      } catch (error) {
        if (!guard.signal.aborted) {
          // A tool validation error says which fields failed only in its metadata.
          const reason = (error as { meta?: { errorsText?: string } }).meta?.errorsText;
          logger.warn(
            `Findings recorder pass failed for ${conversationId} (attempt ${attempt}): ${
              error instanceof Error ? error.message : String(error)
            }${reason ? ` (${reason})` : ''}`
          );
        }
      }
    }
    output ??= flawed;
  } catch (error) {
    if (!guard.signal.aborted) {
      logger.warn(
        `Findings recorder could not start a pass for ${conversationId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  // A final pass that could not extract writes nothing: the chat reply is not a conclusion. Say so:
  // a pass that ended by timeout or by a newer pass is otherwise silent, and the investigation is
  // left without settled hypotheses or proposals.
  if (!output) {
    logger.warn(
      `Findings recorder ${final ? 'final' : 'live'} pass for ${conversationId} wrote nothing: ${
        guard.signal.aborted ? 'it was aborted (timed out or superseded)' : 'no usable answer'
      }`
    );
    return false;
  }
  if (!guard.claimWrite()) {
    logger.warn(
      `Findings recorder ${
        final ? 'final' : 'live'
      } pass for ${conversationId} did not write: a newer pass took over`
    );
    return false;
  }

  // While the investigation runs only the summary and the hypotheses are recorded. A live answer
  // that carries more is not written: the rest is written once, from the final pass.
  const record: FindingsRecord | undefined =
    output && !final
      ? {
          summary: output.summary,
          hypotheses: output.hypotheses.map((hypothesis) => omit(hypothesis, 'evidence')),
          ...(output.impact_map ? { impact_map: output.impact_map } : {}),
          ...(output.events ? { events: output.events } : {}),
        }
      : output;
  // A follow-up already has hypotheses with evidence. A live pass is too thin to revise them
  // faithfully, so it only refreshes the summary and the final pass updates the hypotheses.
  const keepHypotheses = !final && (conversation.rounds?.length ?? 0) > 0;

  const writer = agenticInvestigations.getFindingsWriter(request);
  const conversations = await agentBuilder.conversations.getScopedClient({ request });
  // A severity a user chose is theirs: the recorder is told so, and never replaces it either way.
  // Read again here, not before the model call: a user may change it while the model is answering.
  const severityChosenByUser =
    severityNotices(await readConversation(agentBuilder, request, conversationId)).length > 0;
  const verdict = final ? record?.verdict : undefined;
  // A write replaces the hypothesis and entity lists, so what is stored is read first to keep the
  // evidence of what the pass lists again without any.
  const stored = record
    ? await writer.getFindings({ conversationId }).catch(() => undefined)
    : undefined;

  const writes: Array<[string, () => Promise<unknown>]> = [
    [
      'metadata',
      () =>
        conversations.patchMetadata(conversationId, {
          ...(record?.summary ? { summary: record.summary } : {}),
          ...(final && record?.severity && !severityChosenByUser
            ? { severity: record.severity }
            : {}),
          ...(verdict ? { verdict } : {}),
        }),
    ],
  ];
  if (record && !keepHypotheses) {
    writes.push([
      'hypotheses',
      () =>
        writer.setHypotheses({
          conversationId,
          hypotheses: withStoredEvidence(record.hypotheses, stored?.hypotheses ?? []),
        }),
    ]);
    // Any impact field is a write: a pass may retract the evidence (`null`) or change the
    // entities without restating the summary, and an absent field keeps what is stored.
    if (
      final &&
      (record.impact_summary !== undefined ||
        record.impact_evidence !== undefined ||
        record.impact_entities !== undefined)
    ) {
      const {
        impact_summary: impactSummary,
        impact_entities: entities,
        impact_evidence: impactEvidence,
      } = record;
      writes.push([
        'impact',
        () =>
          writer.setImpact({
            conversationId,
            ...(impactSummary !== undefined ? { summary: impactSummary } : {}),
            // Omitted keeps the stored evidence; `null` removes it.
            ...(impactEvidence !== undefined ? { evidence: impactEvidence } : {}),
            // Omitted keeps the stored entities. The entity form is only for two or more entities
            // affected in different ways, so a shorter list clears it.
            ...(entities !== undefined
              ? {
                  entities:
                    entities.length >= 2
                      ? toImpactEntities(entities, stored?.impactEntities ?? [])
                      : [],
                }
              : {}),
          }),
      ]);
    }
    // Omitted keeps the stored map. A live pass redraws it too, so it follows the evidence.
    // Events ride along with the map so one write updates both; on their own they leave it as is.
    const { impact_map: impactMap, events, timeline } = record;
    if (impactMap) {
      writes.push([
        'impact map',
        () =>
          writer.setImpactMap({
            conversationId,
            impactMap: {
              ...impactMap,
              ...(events?.length ? { events } : {}),
              ...(timeline ? { timeline } : {}),
            },
          }),
      ]);
    } else if (events?.length || timeline) {
      writes.push([
        'impact map events',
        () => writer.addImpactMapEvents({ conversationId, events: events ?? [], timeline }),
      ]);
    }
    const proposals = deps.getProposals?.();
    if (final && proposals && record.proposals?.length) {
      const wanted = record.proposals;
      writes.push([
        'proposals',
        async () => {
          // Read again here: another round may have proposed since the pass started. A title
          // already proposed is not proposed again, whichever way the model worded the rest.
          const key = (title: string) => title.trim().toLowerCase();
          const proposed = new Set(
            (await proposals.listTitles({ request, conversationId })).map(key)
          );
          for (const proposal of wanted) {
            if (proposed.has(key(proposal.title))) continue;
            proposed.add(key(proposal.title));
            await proposals.propose({ request, conversationId, proposal });
          }
        },
      ]);
    }
  }

  const results = await Promise.allSettled(writes.map(([, write]) => write()));
  results.forEach((result, index) => {
    if (result.status === 'rejected') {
      logger.warn(
        `Findings recorder could not write ${writes[index][0]} for ${conversationId}: ${
          result.reason instanceof Error ? result.reason.message : String(result.reason)
        }`
      );
    }
  });
  const wrote = results.some((result) => result.status === 'fulfilled');
  // What the model answered stays in its conversation, so the next pass builds on it.
  if (wrote && record) {
    memory.remember({
      atGroups: countTurns(steps),
      final,
      answer: record as Record<string, unknown>,
    });
  }
  return wrote;
};

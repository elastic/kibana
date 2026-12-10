/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { isEqual, omit } from 'lodash';
import type { CoreStart, KibanaRequest, Logger } from '@kbn/core/server';
import { getEventActorDisplayName, type ConversationRoundStep } from '@kbn/agent-builder-common';
import type { AgentBuilderPluginStart } from '@kbn/agent-builder-server';
import type { InferenceServerStart } from '@kbn/inference-plugin/server';
import { MessageRole, type Message, type ToolCall } from '@kbn/inference-common';
import type { ActionCatalogEntry, ProposalDecision, ProposalStatus } from '@kbn/proposals-common';
import {
  INVESTIGATION_SEVERITY_CHANGED_EVENT_TYPE,
  INVESTIGATION_TEMPLATE_ID,
} from '@kbn/agentic-investigations-plugin/common';
import type { Hypothesis, ImpactEntity } from '@kbn/agentic-investigations-plugin/common';
import type { AgenticInvestigationsPluginStart } from '@kbn/agentic-investigations-plugin/server';
import type { OwnershipClient } from '../ownership/ownership_client';
import { createOptimizeModel } from '../lib/create_optimize_model';
import { createInvestigationUsageTelemetry } from '../lib/investigation_usage_telemetry';
import type { ModelUsageCollector } from '../lib/model_usage_collector';
import { trackBackgroundActivity, type NightshiftTelemetryClient } from '../telemetry';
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
  MAX_OPEN_PROPOSALS,
  entityIdFor,
  findingsOutputSchema,
  limitFindings,
  type FindingsRecord,
  type RecordedProposal,
} from './output_schema';
import { buildRecorderSystemPrompt } from './prompt';
import { RECORDER_MAX_TOOL_CALLS, RECORDER_MAX_TOOL_ROUNDS } from './constants';
import {
  suggestContactsForInvolvedTeams,
  suggestOwnersFromGithub,
  unownedAmong,
  type GithubOwnerLookup,
} from '../github/find_service_owner';
import { applyOwnership, readRoutingInputs } from '../ownership/apply_ownership';
import {
  offerHandover,
  readAlertServices,
  recordInvestigationServices,
  suggestOwnership,
} from '../ownership/recorder_ownership';
import {
  RECORDER_READ_FILE_SCHEMA,
  RECORDER_READ_FILE_TOOL,
  type RecorderWorkspace,
} from './workspace_tools';

export interface ExistingRecorderProposal {
  id: string;
  title: string;
  comment: string;
  status: ProposalStatus;
  decision?: ProposalDecision;
  impact?: string;
  confidence?: string;
  actionWorkflowId?: string;
  actionInput?: Record<string, unknown>;
  expiresAt?: string;
  /** Set once a person approved or declined a gated proposal and its gate is being resumed. */
  gateReleasedAt?: string;
}

/**
 * What the final pass needs from the proposals plugin: what is already proposed, the workflows a
 * proposal can carry, and to propose or revise.
 */
export interface RecorderProposals {
  /**
   * The non-superseded proposals the investigation already has, oldest first: every pending one,
   * and the most recent closed ones.
   */
  list: (args: {
    request: KibanaRequest;
    conversationId: string;
  }) => Promise<ExistingRecorderProposal[]>;
  /** The action workflows the space's users wrote, which a proposal can run once approved. */
  listActions: (args: { request: KibanaRequest }) => Promise<ActionCatalogEntry[]>;
  propose: (args: {
    request: KibanaRequest;
    conversationId: string;
    proposal: RecordedProposal;
  }) => Promise<void>;
  /**
   * Revises exactly `proposalId`, never a later revision of it. Resolves false, writing nothing,
   * when a person decided or revised it first.
   */
  revise: (args: {
    request: KibanaRequest;
    proposalId: string;
    proposal: RecordedProposal;
  }) => Promise<boolean>;
}

export interface FindingsPassDeps {
  getAgentBuilder: () => AgentBuilderPluginStart | undefined;
  getInference: () => InferenceServerStart | undefined;
  getSavedObjects: () => CoreStart['savedObjects'] | undefined;
  getUiSettings: () => CoreStart['uiSettings'] | undefined;
  getAgenticInvestigations: () => AgenticInvestigationsPluginStart | undefined;
  /** Who owns which service; the final pass sets the investigation's team from it. */
  getOwnership?: () => OwnershipClient | undefined;
  /** The person's GitHub connector, to look up who owns a service there. */
  getGithubOwnerLookup?: (request: KibanaRequest) => Promise<GithubOwnerLookup | undefined>;
  /**
   * A read-only view of the investigation's sandbox workspace, for the final pass. Absent or
   * resolving to `undefined` when there is no sandbox: the final pass then answers without files.
   */
  getProposals?: () => RecorderProposals | undefined;
  getWorkspace?: (args: {
    request: KibanaRequest;
    conversationId: string;
    allowedConnectorIds: readonly string[];
  }) => Promise<RecorderWorkspace | undefined>;
  /** Reports each pass's LLM usage, which the round's own usage does not include. */
  telemetry?: NightshiftTelemetryClient;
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

/** Causal and impacted services looked up in GitHub per pass. */
const MAX_GITHUB_OWNER_LOOKUPS = 12;

/** Looks up in GitHub the owner of the services nobody owns. Never throws, never fails the pass. */
const findOwnersInGithub = async ({
  deps,
  ownership,
  request,
  services,
}: {
  deps: Pick<FindingsPassDeps, 'getGithubOwnerLookup' | 'logger'>;
  ownership: OwnershipClient;
  request: KibanaRequest;
  services: readonly string[];
}): Promise<void> => {
  try {
    const github = await deps.getGithubOwnerLookup?.(request);
    if (!github) return;
    const wanted = (await unownedAmong(ownership, request, services)).slice(
      0,
      MAX_GITHUB_OWNER_LOOKUPS
    );
    if (wanted.length === 0) return;
    await suggestOwnersFromGithub({
      ownership,
      request,
      github,
      services: wanted,
      logger: deps.logger,
    });
  } catch (error) {
    deps.logger.warn(
      `Looking for owners in GitHub failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

/**
 * For the teams that own the services this investigation touches, reads their repositories for a
 * missing Slack channel or email and suggests it. A person accepts it on the team; nothing is set.
 */
const suggestTeamContacts = async ({
  deps,
  ownership,
  request,
  services,
}: {
  deps: Pick<FindingsPassDeps, 'getGithubOwnerLookup' | 'logger'>;
  ownership: OwnershipClient;
  request: KibanaRequest;
  services: readonly string[];
}): Promise<void> => {
  try {
    const github = await deps.getGithubOwnerLookup?.(request);
    if (!github) return;
    await suggestContactsForInvolvedTeams({
      ownership,
      request,
      github,
      services,
      logger: deps.logger,
    });
  } catch (error) {
    deps.logger.warn(
      `Looking for team contacts failed: ${error instanceof Error ? error.message : String(error)}`
    );
  }
};

const MAX_METADATA_TEXT_LENGTH = 10_000;
const FALLBACK_SUMMARY_CHARS = 1_000;
/** A malformed structured answer is the usual failure, so a pass asks again before giving up. */
const MAX_ATTEMPTS = 2;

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
  metadata?: {
    summary?: unknown;
    severity?: unknown;
    verdict?: unknown;
    user_tags?: unknown;
    removed_tags?: unknown;
  };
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

const OPEN_PROPOSAL_INPUT_NOTICE_CHARS = 1_000;
const CLOSED_PROPOSAL_COMMENT_NOTICE_CHARS = 240;

const clipNoticeText = (text: string, max: number): string =>
  text.length > max ? `${text.slice(0, max)}…` : text;

const collapseSpace = (text: string): string => text.trim().replace(/\s+/g, ' ');
const titleKey = (title: string): string => collapseSpace(title).toLowerCase();

/**
 * Whether the recorder may still change a proposal. A gated proposal reads `pending` while its
 * approval is being resumed, and after its deadline until the gate settles it: nobody can decide
 * it then, and a revision would inherit the passed deadline.
 */
const isOpenProposal = (proposal: ExistingRecorderProposal, now: number): boolean =>
  proposal.status === 'pending' &&
  proposal.decision === undefined &&
  proposal.gateReleasedAt === undefined &&
  !(proposal.expiresAt !== undefined && Date.parse(proposal.expiresAt) <= now);

const closedOutcomeLabel = ({ decision, status, gateReleasedAt }: ExistingRecorderProposal) => {
  if (status === 'failed') return 'failed';
  if (status === 'executing' || (decision === 'approved' && status === 'pending')) return 'running';
  if (decision === 'approved') return 'applied';
  if (decision === 'dismissed') return 'declined';
  if (status === 'pending') return gateReleasedAt ? 'being decided' : 'expired';
  return status;
};

/** A revision changes nothing a person would see. `revise()` merges the input over the stored one. */
const isSameProposal = (existing: ExistingRecorderProposal, next: RecordedProposal): boolean =>
  titleKey(existing.title) === titleKey(next.title) &&
  collapseSpace(existing.comment) === collapseSpace(next.comment) &&
  (next.impact === undefined || next.impact === existing.impact) &&
  (next.confidence === undefined || next.confidence === existing.confidence) &&
  (next.action_input === undefined ||
    isEqual({ ...existing.actionInput, ...next.action_input }, existing.actionInput ?? {}));

/** Why `next` cannot revise `existing` in place: a revision chain keeps the workflow it started with. */
const workflowMismatch = (
  existing: ExistingRecorderProposal,
  { action_workflow_id: wanted }: RecordedProposal
): string | undefined => {
  if (wanted === undefined || wanted === existing.actionWorkflowId) return undefined;
  return existing.actionWorkflowId
    ? `it runs action workflow [${existing.actionWorkflowId}], not [${wanted}]`
    : `a to-do cannot gain action workflow [${wanted}]`;
};

/**
 * Indexes open proposals as `P1`, `P2`, ... and builds a final-pass notice showing both open and
 * already-closed proposals, so the recorder updates open ones in place and never repeats closed ones.
 */
const buildProposalsContext = (
  existing: readonly ExistingRecorderProposal[],
  now: number
): { byHandle: Map<string, ExistingRecorderProposal>; notice?: string } => {
  const byHandle = new Map<string, ExistingRecorderProposal>();
  if (existing.length === 0) return { byHandle };

  const open = existing.filter((proposal) => isOpenProposal(proposal, now));
  const closed = existing.filter((proposal) => !isOpenProposal(proposal, now));
  const sections: string[] = ['Existing proposed actions on this investigation:'];

  if (open.length > 0) {
    const lines = open.map((proposal, index) => {
      const handle = `P${index + 1}`;
      byHandle.set(handle.toLowerCase(), proposal);
      const ratings = [
        proposal.impact ? `impact: ${proposal.impact}` : undefined,
        proposal.confidence ? `confidence: ${proposal.confidence}` : undefined,
        proposal.actionWorkflowId ? `action_workflow_id: ${proposal.actionWorkflowId}` : undefined,
      ]
        .filter(Boolean)
        .join(', ');
      // Never clipped: a revision replaces the whole comment, so the model rewrites it from what it
      // sees here. At most MAX_OPEN_PROPOSALS are open, which bounds the cost.
      const body = proposal.comment
        .trim()
        .split('\n')
        .map((line) => `  ${line}`)
        .join('\n');
      const input = proposal.actionWorkflowId
        ? `\n  action_input: ${clipNoticeText(
            JSON.stringify(proposal.actionInput ?? {}),
            OPEN_PROPOSAL_INPUT_NOTICE_CHARS
          )}`
        : '';
      return `- ${handle}: ${proposal.title.trim()}${
        ratings ? ` [${ratings}]` : ''
      }\n${body}${input}`;
    });
    const full = open.length >= MAX_OPEN_PROPOSALS;
    sections.push(
      `Open (${open.length} of ${MAX_OPEN_PROPOSALS} open slots used${
        full
          ? ', so no new action can be added: supersede one only to refine that same action, and leave a different action out'
          : ''
      } — leave unchanged ones out; set supersedes to an ID such as P1 to refine or replace in place):\n${lines.join(
        '\n'
      )}`
    );
  }

  if (closed.length > 0) {
    const lines = closed.map((proposal) => {
      const summary = clipNoticeText(
        collapseSpace(proposal.comment),
        CLOSED_PROPOSAL_COMMENT_NOTICE_CHARS
      );
      return `- [${closedOutcomeLabel(proposal)}] ${proposal.title.trim()}${
        summary ? ` — ${summary}` : ''
      }`;
    });
    sections.push(`Already closed (do not re-propose or supersede):\n${lines.join('\n')}`);
  }

  return { byHandle, notice: sections.join('\n\n') };
};

/**
 * Writes the final pass's proposals: a revision in place for each that supersedes an open one or
 * repeats its title, and a new proposal for the rest while fewer than {@link MAX_OPEN_PROPOSALS}
 * are open. What it does not write is logged, so a dropped action is never silent.
 */
const writeRecorderProposals = async ({
  proposals,
  request,
  conversationId,
  openByHandle,
  wanted,
  listedActions,
  logger,
}: {
  proposals: RecorderProposals;
  request: KibanaRequest;
  conversationId: string;
  /** The open proposals as the model was shown them, by lower-cased handle. */
  openByHandle: ReadonlyMap<string, ExistingRecorderProposal>;
  wanted: readonly RecordedProposal[];
  /** Only workflows the catalog listed may run. */
  listedActions: ReadonlySet<string>;
  logger: Logger;
}): Promise<void> => {
  // Re-read right before writing: a human or another round may have acted while the model ran.
  const latest = await proposals.list({ request, conversationId });
  const now = Date.now();
  const latestById = new Map(latest.map((proposal) => [proposal.id, proposal]));
  const openLatest = latest.filter((proposal) => isOpenProposal(proposal, now));
  const openByTitle = new Map<string, ExistingRecorderProposal>();
  for (const proposal of openLatest) {
    const key = titleKey(proposal.title);
    if (!openByTitle.has(key)) openByTitle.set(key, proposal);
  }
  // A title with an open proposal belongs to it, whatever an older closed one was called: a to-do
  // marked as not applied comes back open under the title it was closed with.
  const closedTitles = new Set(
    latest
      .filter((proposal) => !isOpenProposal(proposal, now))
      .map(({ title }) => titleKey(title))
      .filter((key) => !openByTitle.has(key))
  );

  // The model refers to the proposals it was shown: by handle, or failing that by id or title.
  const shown = [...openByHandle.values()];
  const resolveShown = (rawRef: string): ExistingRecorderProposal | undefined => {
    const ref = rawRef.trim();
    return (
      openByHandle.get(ref.toLowerCase()) ??
      shown.find(({ id }) => id === ref) ??
      shown.find(({ title }) => titleKey(title) === titleKey(ref))
    );
  };

  const stillOpen = (id: string): ExistingRecorderProposal | undefined => {
    const current = latestById.get(id);
    return current && isOpenProposal(current, now) ? current : undefined;
  };

  let openCount = openLatest.length;
  const touchedIds = new Set<string>();
  const emittedTitles = new Set<string>();
  const skipped: string[] = [];
  const changedByPerson: string[] = [];
  const failures: string[] = [];

  // One proposal that cannot be written does not stop the ones after it.
  const write = async <T>(title: string, fn: () => Promise<T>): Promise<T | undefined> => {
    try {
      return await fn();
    } catch (error) {
      failures.push(`"${title}": ${error instanceof Error ? error.message : String(error)}`);
      return undefined;
    }
  };
  const revise = async (target: ExistingRecorderProposal, proposal: RecordedProposal) => {
    touchedIds.add(target.id);
    emittedTitles.add(titleKey(proposal.title));
    if (isSameProposal(target, proposal)) return;
    const revised = await write(proposal.title, () =>
      proposals.revise({ request, proposalId: target.id, proposal })
    );
    if (revised === false) changedByPerson.push(`"${target.title}"`);
  };

  for (const proposal of wanted) {
    const { supersedes, title, action_workflow_id: workflowId } = proposal;
    const key = titleKey(title);
    if (workflowId && !listedActions.has(workflowId)) {
      skipped.push(`"${title}": action workflow [${workflowId}] is not offered`);
      continue;
    }

    if (supersedes) {
      const target = resolveShown(supersedes);
      if (!target) {
        skipped.push(`"${title}": supersedes [${supersedes}], which is not an open proposal`);
        continue;
      }
      const current = stillOpen(target.id);
      // Gone from the list or no longer open: a person revised or decided it while the model ran,
      // and the model's text was written from the version they replaced.
      if (!current) {
        changedByPerson.push(`"${target.title}"`);
        continue;
      }
      if (touchedIds.has(current.id)) {
        skipped.push(`"${title}": [${supersedes}] was already updated in this pass`);
        continue;
      }
      if (
        key !== titleKey(current.title) &&
        (emittedTitles.has(key) || closedTitles.has(key) || openByTitle.has(key))
      ) {
        skipped.push(`"${title}": another proposal already has this title`);
        continue;
      }
      const mismatch = workflowMismatch(current, proposal);
      if (mismatch) {
        skipped.push(`"${title}": ${mismatch}`);
        continue;
      }
      await revise(current, proposal);
      continue;
    }

    if (emittedTitles.has(key)) continue;
    const shownSame = shown.find((shownProposal) => titleKey(shownProposal.title) === key);
    if (shownSame && !stillOpen(shownSame.id)) {
      emittedTitles.add(key);
      changedByPerson.push(`"${shownSame.title}"`);
      continue;
    }
    if (closedTitles.has(key)) continue;

    const sameOpen = openByTitle.get(key);
    if (sameOpen) {
      if (touchedIds.has(sameOpen.id)) continue;
      const mismatch = workflowMismatch(sameOpen, proposal);
      if (mismatch) {
        skipped.push(`"${title}": ${mismatch}`);
        continue;
      }
      await revise(sameOpen, proposal);
      continue;
    }

    if (openCount >= MAX_OPEN_PROPOSALS) {
      skipped.push(
        `"${title}": ${openCount} proposals are already open, the most an investigation holds is ${MAX_OPEN_PROPOSALS}`
      );
      continue;
    }
    emittedTitles.add(key);
    const created = await write(title, async () => {
      await proposals.propose({ request, conversationId, proposal });
      return true;
    });
    if (created) openCount++;
  }

  if (changedByPerson.length > 0) {
    logger.info(
      `Findings recorder left ${changedByPerson.join(
        ', '
      )} for ${conversationId} unchanged: a person revised or decided it during the pass`
    );
  }
  if (skipped.length > 0) {
    logger.warn(
      `Findings recorder did not write ${
        skipped.length
      } proposal(s) for ${conversationId}: ${skipped.join('; ')}`
    );
  }
  if (failures.length > 0) {
    throw new Error(failures.join('; '));
  }
};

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
  conversation: ConversationLike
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
export const runFindingsPass = (
  deps: FindingsPassDeps,
  params: FindingsPassParams
): Promise<boolean> =>
  trackBackgroundActivity(
    {
      telemetry: deps.telemetry,
      activity: 'findings_recorder',
      conversationId: params.conversationId,
    },
    (modelUsage) => runTrackedFindingsPass(deps, params, modelUsage)
  );

const runTrackedFindingsPass = async (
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
  }: FindingsPassParams,
  modelUsage: ModelUsageCollector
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
  let actions: ActionCatalogEntry[] = [];
  let openByHandle = new Map<string, ExistingRecorderProposal>();
  try {
    const model = await createOptimizeModel({
      request,
      roundConnectorId: connectorId,
      agentBuilder,
      inference: deps.getInference(),
      savedObjects: deps.getSavedObjects(),
      uiSettings: deps.getUiSettings(),
      telemetryMetadata: createInvestigationUsageTelemetry(conversationId),
      modelUsage,
      logger,
    });
    if (!model) return false;

    if (memory.turns().length === 0) {
      const stored = await storedRecord(
        agenticInvestigations,
        request,
        conversationId,
        conversation
      );
      if (stored) memory.remember({ atGroups: 0, final: false, answer: stored });
    }
    // Only the final pass proposes, so only it is shown what is already proposed.
    const existingProposals = final
      ? ((await deps
          .getProposals?.()
          ?.list({ request, conversationId })
          .catch(() => [])) ?? [])
      : [];
    const { byHandle, notice: proposalsNotice } = buildProposalsContext(
      existingProposals,
      Date.now()
    );
    openByHandle = byHandle;
    const notices = [
      ...severityNotices(conversation),
      ...(proposalsNotice ? [proposalsNotice] : []),
    ];
    // Only the final pass proposes, so only it is told which workflows a proposal can run.
    actions = final
      ? ((await deps
          .getProposals?.()
          ?.listActions({ request })
          .catch((error) => {
            logger.warn(
              `Findings recorder could not list action workflows for ${conversationId}: ${
                error instanceof Error ? error.message : String(error)
              }`
            );
            return [];
          })) ?? [])
      : [];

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
    const ask = async (
      conversationMessages: Message[],
      toolDefinitions: Record<string, unknown>,
      toolChoice: unknown,
      withFiles: boolean
    ) =>
      (await model.inferenceClient.chatComplete({
        system: buildRecorderSystemPrompt({ final, files: withFiles, actions }),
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
      if (parsed.success) return limitFindings(parsed.data);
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
      try {
        return await ws.readFile({
          path: String(args.path ?? ''),
          offset: typeof args.offset === 'number' ? args.offset : undefined,
          length: typeof args.length === 'number' ? args.length : undefined,
        });
      } catch (error) {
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
    for (let attempt = 1; attempt <= MAX_ATTEMPTS && !output && !guard.signal.aborted; attempt++) {
      try {
        const response = await ask(
          plainMessages,
          tools,
          { function: STRUCTURED_OUTPUT_TOOL },
          false
        );
        const call = response.toolCalls?.find((c) => c.function.name === STRUCTURED_OUTPUT_TOOL);
        output = parseRecord(call?.function.arguments, `attempt ${attempt}`);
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
  } catch (error) {
    if (!guard.signal.aborted) {
      logger.warn(
        `Findings recorder could not start a pass for ${conversationId}: ${
          error instanceof Error ? error.message : String(error)
        }`
      );
    }
  }

  // A final pass that could not extract still records the agent's own answer as the verdict.
  if (!output && !(final && answer)) return false;
  if (!guard.claimWrite()) return false;

  // While the investigation runs only the summary and the hypotheses are recorded. A live answer
  // that carries more is not written: the rest is written once, from the final pass.
  const record: FindingsRecord | undefined =
    output && !final
      ? {
          summary: output.summary,
          hypotheses: output.hypotheses.map((hypothesis) => omit(hypothesis, 'evidence')),
        }
      : output;
  // A follow-up already has hypotheses with evidence. A live pass is too thin to revise them
  // faithfully, so it only refreshes the summary and the final pass updates the hypotheses.
  const keepHypotheses = !final && (conversation.rounds?.length ?? 0) > 0;

  const writer = agenticInvestigations.getFindingsWriter(request);
  const conversations = await agentBuilder.conversations.getScopedClient({ request });
  // A severity a user chose is theirs: the recorder is told so, and never replaces it either way.
  // Read again here, not before the model call: a user may change it while the model is answering.
  const freshConversation = await readConversation(agentBuilder, request, conversationId);
  const severityChosenByUser = severityNotices(freshConversation).length > 0;
  const verdict = final
    ? (record?.verdict ?? answer?.slice(0, MAX_METADATA_TEXT_LENGTH))
    : undefined;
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
          ...(record?.summary
            ? { summary: record.summary }
            : // A final pass without a record replaces an early live summary with the answer.
              final && answer
              ? { summary: answer.slice(0, FALLBACK_SUMMARY_CHARS) }
              : {}),
          ...(final && record?.severity && !severityChosenByUser
            ? { severity: record.severity }
            : {}),
          ...(verdict ? { verdict } : {}),
        }),
    ],
  ];
  // The investigation's services and owning team, from the ownership records, once the agent has
  // finished. A team a person chose is never changed. Ownership the agent learned is only ever
  // suggested: a person confirms it on the Ownership pages.
  const ownership = deps.getOwnership?.();
  if (final && ownership) {
    writes.push([
      'ownership',
      async () => {
        const alertServices = await readAlertServices(
          agenticInvestigations,
          request,
          conversationId
        );
        const entityNames =
          record?.impact_entities?.map(({ name }) => name) ??
          stored?.impactEntities?.map(({ id, name }) => name ?? id) ??
          [];
        await suggestOwnership({
          ownership,
          request,
          suggestions: record?.ownership ?? [],
          services: record?.services ?? [],
        });
        // Every time: a service nobody owns is looked up in GitHub, so the responsible and
        // impacted teams can be set. The owner found is a suggestion, as any other.
        await findOwnersInGithub({
          deps,
          ownership,
          request,
          services: [
            ...alertServices,
            ...(record?.cause_service ? [record.cause_service] : []),
            ...(record?.impacted_services ?? []),
            ...(record?.services ?? []),
            ...entityNames,
          ],
        });
        // The teams that own what this touches may lack a Slack channel or email: suggest them
        // for the person to accept on the team, so they are filled in by the time it matters.
        await suggestTeamContacts({
          deps,
          ownership,
          request,
          services: [
            ...alertServices,
            ...(record?.cause_service ? [record.cause_service] : []),
            ...(record?.impacted_services ?? []),
            ...(record?.services ?? []),
            ...entityNames,
          ],
        });
        // What the agent stated is recorded first, so the ownership below derives from it: the
        // owner of the cause is the suggested responsible team, owners of the rest are impacted.
        await recordInvestigationServices({
          conversations,
          conversationId,
          causeService: record?.cause_service,
          impactedServices: record?.impacted_services,
          services: record?.services,
        });
        await applyOwnership({
          conversations,
          conversationId,
          // Only the alerted service routes; the owners of what the agent found are impacted.
          subjectServices: alertServices,
          impactServices: [
            ...(record?.services ?? []),
            ...(record?.cause_service ? [record.cause_service] : []),
            ...(record?.impacted_services ?? []),
            ...entityNames,
          ],
          ...(await readRoutingInputs(ownership, request)),
          logger,
        });
        await offerHandover({
          ownership,
          request,
          conversations,
          conversationId,
          causeService: record?.cause_service,
        });
      },
    ]);
  }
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
    const proposals = deps.getProposals?.();
    if (final && proposals && record.proposals?.length) {
      // Only workflows the catalog listed may run: the model may name one that does not exist,
      // or one that is not an always-gate action of this space. Such a proposal is not written.
      const listedActions = new Set(actions.map(({ workflowId }) => workflowId));
      const wanted = record.proposals;
      writes.push([
        'proposals',
        () =>
          writeRecorderProposals({
            proposals,
            request,
            conversationId,
            openByHandle,
            wanted,
            listedActions,
            logger,
          }),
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { v5 as uuidv5 } from 'uuid';
import type { ActionCatalogEntry, ActionSubjectKind } from '@kbn/alertzero-common';
import { MATCH_REVIEW_TITLE, isUnlinkedExecution } from '@kbn/alertzero-common';
import type { JsonSchema } from '@kbn/workflows';
import {
  MAX_SUMMARY_BULLETS_CHARS,
  MAX_SUMMARY_PROPOSAL_BULLETS,
  type PackageReportBehavior,
  type PackageReportInput,
} from '../../../../../common/workers/continuous_threat_hunt/package_report';
import { buildProposalSubjectKey, PROPOSAL_SUBJECT_UUID_NAMESPACE } from '../../../proposals/dedup';
import {
  buildMatchReviewComment,
  buildProposalComment,
  buildProposalTitle,
  buildRecommendationComment,
  describeProcess,
} from './proposal_copy';
import {
  attributedTechniqueIds,
  DEFEND_ACTION_KINDS,
  isStale,
  selectHostActions,
  selectProcessActions,
  type ProcessActionKind,
} from './select_process_actions';
import type {
  CurrentRunHost,
  CurrentRunState,
  DecidePackageReportResult,
  Subject,
  SubjectKind,
  UnconfirmedFinding,
  UnconfirmedMatch,
  UnresolvedMintPayload,
} from './types';

const PROCESS_ACTION_LABELS: Record<ProcessActionKind, string> = {
  kill: 'Kill',
  suspend: 'Suspend',
  memory_dump: 'Memory dump',
};

/** Catalog categories packaging may mint from. `configure` entries are never fillable. */
const PACKAGEABLE_CATEGORIES = ['respond', 'investigate'];

/**
 * Every subject packaging could act on, in a stable order: each host, then its processes.
 * Unreachable hosts stay in the list; callers filter.
 */
export const collectSubjects = (state: CurrentRunState): Subject[] => {
  const subjects: Subject[] = [];
  for (const host of state.hosts) {
    const reachable = host.enrolled && host.agentId !== undefined;
    subjects.push({ kind: 'host', value: host.name, reachable, host });
    // A selector's `hostName` names the host it was actually observed on; applying it to
    // every enrolled host would mint a kill-process proposal against the wrong agent.
    for (const processSelector of state.processSelectors) {
      if (processSelector.hostName === host.name) {
        subjects.push({
          kind: 'process',
          value: processSelector.processName,
          reachable,
          host,
          processSelector,
        });
      }
    }
  }
  return subjects;
};

/** Stable id for the key material's second slot; undefined for a host with no agent id. */
const subjectId = (subject: Subject): string | undefined => subject.host.agentId;

/**
 * Input keys each subject kind can supply. An action whose `required` keys fall outside its
 * declared kind's set is a YAML mistake and is never fillable.
 */
const SUPPLIED_KEYS: Record<SubjectKind, readonly string[]> = {
  host: ['endpoint_ids'],
  process: ['endpoint_ids', 'parameters'],
};

/**
 * One per Investigation, unlike the keys above: a recommendation has no host or action to share
 * with another Investigation, and a rerun of the same report must settle onto the same one.
 */
const buildRecommendationSubjectKey = (conversationId: string): string =>
  uuidv5(`${conversationId}|recommendation`, PROPOSAL_SUBJECT_UUID_NAMESPACE);

const schemaRequiredKeys = (schema: JsonSchema | undefined): string[] => {
  if (!schema || typeof schema !== 'object') {
    return [];
  }
  const required = (schema as { required?: unknown }).required;
  return Array.isArray(required) ? required.filter((key) => typeof key === 'string') : [];
};

const schemaRequires = (schema: JsonSchema | undefined, key: string): boolean =>
  schemaRequiredKeys(schema).includes(key);

const schemaHasProperty = (schema: JsonSchema | undefined, key: string): boolean => {
  if (!schema || typeof schema !== 'object') {
    return false;
  }
  const properties = (schema as { properties?: Record<string, unknown> }).properties;
  return properties !== undefined && key in properties;
};

const actionInputSchema = (entry: ActionCatalogEntry): JsonSchema | undefined => {
  const schema = entry.inputSchema;
  if (!schema || typeof schema !== 'object') {
    return undefined;
  }
  const nested = (schema as { properties?: Record<string, JsonSchema> }).properties?.actionInput;
  // Catalog entries publish the manual-trigger inputs object; some wrap under actionInput.
  if (nested && schemaHasProperty(schema, 'actionInput')) {
    return nested;
  }
  return schema;
};

const needsProcessParameters = (schema: JsonSchema | undefined): boolean =>
  !!schema && (schemaRequires(schema, 'parameters') || schemaHasProperty(schema, 'parameters'));

/**
 * Kinds the action acts on. An entry installed from a definition that predates
 * `actionMetadata.subject` carries no `subjects`; it is inferred process when its schema
 * has `parameters`, else host, which is exactly the pre-subject rule.
 */
const actionSubjectKinds = (entry: ActionCatalogEntry): ActionSubjectKind[] =>
  entry.subjects ?? [needsProcessParameters(actionInputSchema(entry)) ? 'process' : 'host'];

/**
 * True when the catalog entry acts on the subject's kind and every `required` key of its
 * `actionInput` schema is one that kind can supply. Entries without inputSchema are unfillable.
 *
 * A process-scoped action requires `processSelector.entityId` specifically, not a bare
 * `pid`: PIDs are reused by the OS, and between minting and an analyst's approval (the
 * gate's decision window is measured in days) a bare PID can come to belong to an
 * unrelated process. `entity_id` is Endpoint's durable per-process identity and doesn't
 * have that failure mode. A selector with only a `pid` still surfaces for the
 * recommendation path (see `decidePackageReport`'s `processUncovered`) — it just can't
 * back an executable kill/suspend.
 */
export const canFillRespondAction = ({
  entry,
  subject,
}: {
  entry: ActionCatalogEntry;
  subject: Subject;
}): boolean => {
  if (entry.category === 'configure') {
    return false;
  }
  const schema = actionInputSchema(entry);
  if (!schema) {
    return false;
  }
  if (!actionSubjectKinds(entry).includes(subject.kind)) {
    return false;
  }
  const supplied = SUPPLIED_KEYS[subject.kind];
  if (!schemaRequiredKeys(schema).every((key) => supplied.includes(key))) {
    return false;
  }
  if (!schemaHasProperty(schema, 'endpoint_ids')) {
    return false;
  }
  if (subject.kind === 'process') {
    return subject.processSelector.entityId !== undefined;
  }
  return true;
};

/** Writes only the keys the schema declares, filled from the subject by kind. */
export const buildActionInput = ({
  entry,
  subject,
}: {
  entry: ActionCatalogEntry;
  subject: Subject;
}): Record<string, unknown> | undefined => {
  if (!canFillRespondAction({ entry, subject })) {
    return undefined;
  }
  const schema = actionInputSchema(entry);
  const agentId = subject.host.agentId;
  if (agentId === undefined) {
    return undefined;
  }
  const actionInput: Record<string, unknown> = { endpoint_ids: [agentId] };
  if (subject.kind === 'process' && needsProcessParameters(schema)) {
    // `canFillRespondAction` above already guarantees `processSelector.entityId` is set.
    // Memory dump's request schema also takes `type`; only process dumps are proposed.
    const scope =
      DEFEND_ACTION_KINDS[entry.workflowId] === 'memory_dump' ? { type: 'process' } : {};
    actionInput.parameters = { ...scope, entity_id: subject.processSelector.entityId };
  }
  return actionInput;
};

const MAX_SUMMARY_HOST_NAME_CHARS = 253;

const truncate = (value: string, max: number): string =>
  value.length > max ? `${value.slice(0, max - 1)}…` : value;

/**
 * Bounded bullet list for the run conclusion. `proposals` stays whole (it drives the gate
 * fan-out); only this prose view is capped, and everything left out is reported as a count.
 */
export const buildProposalSummaryBullets = (
  proposals: UnresolvedMintPayload[]
): { bullets: string[]; omittedCount: number } => {
  const bullets: string[] = [];
  let usedChars = 0;
  for (const p of proposals.slice(0, MAX_SUMMARY_PROPOSAL_BULLETS)) {
    const host = p.hostName
      ? ` on \`${truncate(p.hostName, MAX_SUMMARY_HOST_NAME_CHARS)}\``
      : p.subject
        ? ` for ${p.subject.kind} \`${truncate(p.subject.value, MAX_SUMMARY_HOST_NAME_CHARS)}\``
        : '';
    const action = p.actionWorkflowId
      ? `: runs \`${p.actionWorkflowId}\` on approval`
      : ': recommendation only';
    const bullet = `- **${p.title || p.category}**${host}${action}`;
    // +1 for the newline between bullets.
    if (usedChars + bullet.length + 1 > MAX_SUMMARY_BULLETS_CHARS) {
      break;
    }
    bullets.push(bullet);
    usedChars += bullet.length + 1;
  }
  return { bullets, omittedCount: proposals.length - bullets.length };
};

const buildClosureSummary = (state: CurrentRunState): string => {
  const title = state.titles[0] ?? `Hunt run ${state.runId}`;
  const evidence =
    state.evidenceLines.length > 0
      ? ` Evidence: ${state.evidenceLines.slice(0, 5).join('; ')}.`
      : '';
  if (!state.hasConfirmedHit) {
    return `${title}. No confirmed hits.${evidence}`;
  }
  const hostPart =
    state.hosts.length > 0
      ? ` Hosts: ${state.hosts.map((h) => h.name).join(', ')}.`
      : ' No eligible hosts.';
  const userPart = state.users.length > 0 ? ` Users: ${state.users.join(', ')}.` : '';
  const servicePart = state.services.length > 0 ? ` Services: ${state.services.join(', ')}.` : '';
  return `${title}. Confirmed hit.${hostPart}${userPart}${servicePart}${evidence}`;
};

/** e.g. `dev-user (user) and escalated-role (service)`; users first, then services. */
const describeIdentities = ({ users, services }: { users: string[]; services: string[] }): string =>
  [...users.map((u) => `${u} (user)`), ...services.map((s) => `${s} (service)`)].join(' and ');

/** Why the recommendation fired, one line per reason that actually held. */
const buildRecommendationReasonLines = ({
  hasExecutable,
  unenrolledHosts,
  users,
  services,
  hasIocIndicator,
  hasUnnamedIdentityEntity,
  evidenceOutsideActionable,
  processUncovered,
  hasHeldBack,
}: {
  hasExecutable: boolean;
  unenrolledHosts: CurrentRunHost[];
  users: string[];
  services: string[];
  hasIocIndicator: boolean;
  /** An identity named by a field (`user.email`, `user.id`, `service.id`) this run can't act on. */
  hasUnnamedIdentityEntity: boolean;
  evidenceOutsideActionable: boolean;
  processUncovered: boolean;
  hasHeldBack: boolean;
}): string[] => {
  const lines: string[] = [];
  if (!hasExecutable) {
    lines.push('No respond action could be filled for this finding.');
  }
  // A remote-only host was never looked up in this deployment's Fleet, so "not enrolled"
  // would be a claim nothing checked; it gets its own line naming where it was seen.
  const remoteHosts = unenrolledHosts.filter((h) => h.remoteClusters !== undefined);
  const localUnenrolled = unenrolledHosts.filter((h) => h.remoteClusters === undefined);
  if (localUnenrolled.length > 0) {
    lines.push(
      `${localUnenrolled.length === 1 ? 'Host' : 'Hosts'} ${localUnenrolled
        .map((h) => h.name)
        .join(', ')} ${
        localUnenrolled.length === 1 ? 'is' : 'are'
      } not enrolled, so no Defend action reaches ${localUnenrolled.length === 1 ? 'it' : 'them'}.`
    );
  }
  if (remoteHosts.length > 0) {
    lines.push(
      `${remoteHosts.length === 1 ? 'Host' : 'Hosts'} ${remoteHosts
        .map((h) => `${h.name} (${(h.remoteClusters ?? []).join(', ')})`)
        .join(', ')} ${
        remoteHosts.length === 1 ? 'was' : 'were'
      } seen only on a remote cluster, so response actions from this deployment can't reach ${
        remoteHosts.length === 1 ? 'it' : 'them'
      }.`
    );
  }
  const identityCount = users.length + services.length;
  if (identityCount > 0) {
    lines.push(
      `${identityCount === 1 ? 'Identity' : 'Identities'} ${describeIdentities({
        users,
        services,
      })} ${identityCount === 1 ? 'is' : 'are'} implicated; a host action does not reach ${
        identityCount === 1 ? 'it' : 'them'
      }.`
    );
  }
  if (hasIocIndicator || hasUnnamedIdentityEntity) {
    lines.push(
      'Part of the evidence for this finding is not host-scoped, so a host action would not close it.'
    );
  }
  // Says what was observed -- an event whose index is not among the run's `actionable_indices` --
  // rather than concluding the finding is not host-scoped. An empty actionable set also means
  // the mapping classifier was degraded, and the run cannot tell that apart from a customer
  // with no process telemetry; neither reading would justify the stronger claim.
  if (evidenceOutsideActionable) {
    lines.push(
      'Some evidence came from indices not known to carry a process identity to act on, so a host action would not close it on its own.'
    );
  }
  if (processUncovered) {
    lines.push('A process was implicated but could not be resolved to a live process to act on.');
  }
  if (hasHeldBack) {
    lines.push('Not every Defend action was proposed for this finding; see Held back.');
  }
  return lines;
};

const buildRecommendationProposal = ({
  conversationId,
  state,
  reasonLines,
  heldBackLines,
}: {
  conversationId: string;
  state: CurrentRunState;
  reasonLines: string[];
  heldBackLines: string[];
}): UnresolvedMintPayload => ({
  subjectKey: buildRecommendationSubjectKey(conversationId),
  conversationId,
  // Fixed, not per-host/per-action like buildProposalTitle below: this Proposal isn't scoped
  // to one host or action, so there's no single subject to name in a dynamic title.
  title: 'Analyst recommendation',
  comment: buildRecommendationComment({
    reasonLines,
    manualRemediation: state.manualRemediation,
    state,
    heldBackLines,
  }),
  // TODO: give this its own queue category once the UI has a place to show it separately
  // from executable proposals; a stored keyword move, not a schema change.
  category: 'respond',
  confidence: 'medium',
});

/**
 * One per Investigation and set of matched techniques, with the severity of each Suspected hit. A
 * rerun that reads a match differently opens its own, because a pending recommendation's text is never revised.
 */
const buildMatchReviewSubjectKey = (conversationId: string, matches: UnconfirmedMatch[]): string =>
  uuidv5(
    `${conversationId}|match_review|${[
      ...new Set(
        matches.map(({ techniqueId, suspectedSeverity }) =>
          suspectedSeverity ? `${techniqueId}:${suspectedSeverity}` : techniqueId
        )
      ),
    ]
      .sort()
      .join(',')}`,
    PROPOSAL_SUBJECT_UUID_NAMESPACE
  );

/** The recommendation that lists the matches nothing ties to the report. It proposes no action. */
export const buildMatchReviewProposal = ({
  conversationId,
  matches,
}: {
  conversationId: string;
  matches: UnconfirmedMatch[];
}): UnresolvedMintPayload => ({
  subjectKey: buildMatchReviewSubjectKey(conversationId, matches),
  conversationId,
  title: MATCH_REVIEW_TITLE,
  comment: buildMatchReviewComment(matches),
  category: 'respond',
  confidence: 'low',
});

/**
 * One match per behavior whose rows nothing ties to the report, on a technique no confirmed
 * finding corroborated. Read from the behaviors, so a finding that did not attach still leaves one.
 */
export const collectUnconfirmedMatches = ({
  behaviors = [],
  corroboratedTechniques = [],
  findings,
}: {
  behaviors?: PackageReportBehavior[];
  corroboratedTechniques?: string[];
  /** What each unconfirmed finding names, by technique. */
  findings: Record<string, UnconfirmedFinding>;
}): UnconfirmedMatch[] =>
  behaviors.flatMap(({ technique_id: techniqueId, technique_name: techniqueName, execution }) =>
    execution && isUnlinkedExecution(execution) && !corroboratedTechniques.includes(techniqueId)
      ? [
          {
            techniqueId,
            ...(techniqueName ? { techniqueName } : {}),
            rowCount: execution.row_count,
            rowLimitReached: execution.row_limit_reached === true,
            ...findings[techniqueId],
          },
        ]
      : []
  );

/**
 * What packaging does with a run's matches:
 * - `as_today`: nothing new, including a confirmed hit whose review finding did not attach.
 * - `review_beside_hit`: confirmed packaging plus the review recommendation.
 * - `review_without_hit`: no dismissal; the review recommendation is the only Proposal.
 */
export type MatchHandling = 'as_today' | 'review_beside_hit' | 'review_without_hit';

export interface MatchRunFacts {
  huntStatus: PackageReportInput['huntStatus'];
  /** The step's `hasConfirmedHit` input, not whether a confirmed finding was read. */
  hasConfirmedHit: boolean;
  /** Fewer confirmed findings were read than the run prepared. */
  confirmedFindingsMissing: boolean;
  matchCount: number;
  /** Fewer "Needs review" findings were read than the run prepared matches. */
  reviewFindingsMissing: boolean;
}

/** Checked in order; the first row whose `when` holds decides, and a run no row names packages as today. */
const MATCH_HANDLING_ROWS: ReadonlyArray<{
  when: (facts: MatchRunFacts) => boolean;
  handling: MatchHandling;
}> = [
  { when: ({ confirmedFindingsMissing }) => confirmedFindingsMissing, handling: 'as_today' },
  { when: ({ huntStatus }) => huntStatus === 'partial', handling: 'as_today' },
  // Beside a hit, a missing review finding drops only the review recommendation.
  {
    when: ({ hasConfirmedHit, reviewFindingsMissing }) => hasConfirmedHit && reviewFindingsMissing,
    handling: 'as_today',
  },
  {
    when: ({ huntStatus, hasConfirmedHit, matchCount }) =>
      huntStatus === 'retired_incomplete' && hasConfirmedHit && matchCount > 0,
    handling: 'review_beside_hit',
  },
  {
    when: ({ huntStatus, hasConfirmedHit, matchCount }) =>
      huntStatus === 'retired_incomplete' && !hasConfirmedHit && matchCount > 0,
    handling: 'review_without_hit',
  },
];

/** Whether a run's matches open a review recommendation, and beside what. */
export const decideMatchHandling = (facts: MatchRunFacts): MatchHandling =>
  MATCH_HANDLING_ROWS.find(({ when }) => when(facts))?.handling ?? 'as_today';

/**
 * Per-host Defend action selection (one primary response per process, conditional isolate),
 * generic fan-out for any other fillable action, plus the analyst-recommendation mint rule.
 * Pure: no I/O.
 */
export const decidePackageReport = ({
  conversationId,
  state,
  catalog,
}: {
  conversationId: string;
  state: CurrentRunState;
  catalog: { ok: true; actions: ActionCatalogEntry[] } | { ok: false; reason: 'catalog_error' };
}): DecidePackageReportResult => {
  const closureSummary = buildClosureSummary(state);

  if (!state.hasConfirmedHit) {
    return { dismiss: true, proposals: [], closureSummary };
  }

  const unenrolled = state.hosts.filter((h) => !h.enrolled || !h.agentId);
  const actions = catalog.ok
    ? catalog.actions.filter((a) => a.category && PACKAGEABLE_CATEGORIES.includes(a.category))
    : [];
  // The selection table governs the Defend actions it names; any other fillable entry keeps
  // the generic fan-out so a future action is not silently dropped.
  const known = new Map<ProcessActionKind | 'isolate', ActionCatalogEntry>();
  const other: ActionCatalogEntry[] = [];
  for (const entry of actions) {
    const kind = DEFEND_ACTION_KINDS[entry.workflowId];
    if (kind) {
      known.set(kind, entry);
    } else {
      other.push(entry);
    }
  }

  const proposals: UnresolvedMintPayload[] = [];
  const seenSubjectKeys = new Set<string>();
  const heldBackLines: string[] = [];

  const mint = ({
    entry,
    subject,
    ruleLine,
  }: {
    entry: ActionCatalogEntry;
    subject: Subject;
    ruleLine?: string;
  }): void => {
    const id = subjectId(subject);
    const actionInput = buildActionInput({ entry, subject });
    if (id === undefined || !actionInput) {
      // A process-scoped action that cannot be built because the selector has no `entity_id`
      // (a bare pid is never enough to back an executable action) would otherwise vanish
      // without a trace, and `processUncovered` stays quiet once any other process has one.
      if (
        subject.kind === 'process' &&
        subject.processSelector.entityId === undefined &&
        needsProcessParameters(actionInputSchema(entry))
      ) {
        heldBackLines.push(
          `${entry.name} was selected for ${describeProcess(subject.processSelector)} on ${
            subject.host.name
          } but was not proposed: the process has no entity_id, and a bare PID can be reused by the OS before an analyst approves the action`
        );
      }
      return;
    }
    const subjectKey = buildProposalSubjectKey({
      subjectId: id,
      actionWorkflowId: entry.workflowId,
      ...(subject.kind === 'process' && { processKey: subject.processSelector.processKey }),
    });
    if (seenSubjectKeys.has(subjectKey)) {
      return;
    }
    seenSubjectKeys.add(subjectKey);
    proposals.push({
      subjectKey,
      conversationId,
      // Per-subject title so two process-scoped proposals on the same host (e.g.
      // suspend for two different pids) read as distinct, not duplicates.
      title: buildProposalTitle({ entry, subject }),
      comment: buildProposalComment({ entry, subject, state, ruleLine }),
      category: entry.category ?? 'respond',
      impact: entry.impact,
      actionWorkflowId: entry.workflowId,
      actionInput,
      hostName: subject.host.name,
      subject: { kind: subject.kind, value: subject.value },
    });
  };

  // A held-back line only makes sense for an action the catalog could have offered.
  const processKinds: ProcessActionKind[] = ['kill', 'suspend', 'memory_dump'];
  const hasProcessKinds = processKinds.some((kind) => known.has(kind));
  const isolate = known.get('isolate');

  if (catalog.ok && actions.length > 0) {
    const reachable = collectSubjects(state).filter((s) => s.reachable);

    // Defend actions the selection table governs apply to enrolled hosts and their processes.
    for (const host of state.hosts.filter((h) => h.enrolled && h.agentId)) {
      const hostProcessSelectors = state.processSelectors.filter(
        (selector) => selector.hostName === host.name
      );

      let activeProcessCount = 0;
      const hostTechniqueIds: string[] = [];
      for (const processSelector of hostProcessSelectors) {
        const decision = selectProcessActions({ selector: processSelector, host, state });
        if (!isStale(processSelector, state)) {
          activeProcessCount += 1;
          hostTechniqueIds.push(...attributedTechniqueIds(processSelector));
        }
        if (!hasProcessKinds) {
          continue;
        }
        if (decision.heldBack) {
          heldBackLines.push(decision.heldBack);
        }
        const subject: Subject = {
          kind: 'process',
          value: processSelector.processName,
          reachable: true,
          host,
          processSelector,
        };
        for (const kind of decision.actions) {
          // A kind the catalog does not have (e.g. memory dump not installed) is not minted but
          // is held back by name; the rest of the decision still mints.
          const entry = known.get(kind);
          if (entry) {
            mint({ entry, subject, ruleLine: decision.why });
          } else {
            heldBackLines.push(
              `${PROCESS_ACTION_LABELS[kind]} was selected for ${describeProcess(
                processSelector
              )} on ${host.name} but that action is not installed`
            );
          }
        }
      }

      if (isolate) {
        const hostDecision = selectHostActions({
          host,
          state,
          activeProcessCount,
          hostTechniqueIds,
        });
        if (hostDecision.isolate) {
          mint({
            entry: isolate,
            subject: { kind: 'host', value: host.name, reachable: true, host },
            ruleLine: hostDecision.why,
          });
        } else if (hostDecision.heldBack) {
          heldBackLines.push(hostDecision.heldBack);
        }
      }
    }

    // Any other fillable action keeps the generic fan-out over every reachable subject its
    // declared kinds accept.
    for (const subject of reachable) {
      for (const entry of other) {
        mint({ entry, subject });
      }
    }
  }

  const hasExecutable = proposals.length > 0;
  const hasIdentity = state.users.length > 0 || state.services.length > 0;
  const evidenceOutsideActionable = !state.allEventsActionable;
  const notHostScoped =
    hasIdentity ||
    state.hasIocIndicator ||
    state.hasUnnamedIdentityEntity ||
    evidenceOutsideActionable;
  // Covers both "no process selector was found at all" and "a selector was found but only
  // as a bare pid" (no `entityId`): `canFillRespondAction` above refuses to back an
  // executable action with a bare pid, since PID reuse can point it at the wrong process by
  // the time an analyst approves it, so both shapes land here as process evidence that could
  // not back an action. Only worth flagging once something else did mint for a host with
  // process evidence; "nothing minted at all" is already covered by `!hasExecutable` above.
  const hasDurableProcessIdentity = state.processSelectors.some((s) => s.entityId !== undefined);
  const processUncovered =
    hasExecutable &&
    state.hasProcessBearingEvent &&
    !hasDurableProcessIdentity &&
    !proposals.some((p) => p.actionInput?.parameters !== undefined);
  const needsRecommendation =
    !hasExecutable ||
    unenrolled.length > 0 ||
    notHostScoped ||
    processUncovered ||
    heldBackLines.length > 0;

  if (needsRecommendation) {
    const reasonLines = buildRecommendationReasonLines({
      hasExecutable,
      unenrolledHosts: unenrolled,
      users: state.users,
      services: state.services,
      hasIocIndicator: state.hasIocIndicator,
      hasUnnamedIdentityEntity: state.hasUnnamedIdentityEntity,
      evidenceOutsideActionable,
      processUncovered,
      hasHeldBack: heldBackLines.length > 0,
    });
    proposals.push(
      buildRecommendationProposal({ conversationId, state, reasonLines, heldBackLines })
    );
  }

  return { dismiss: false, proposals, closureSummary };
};

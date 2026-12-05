/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, AlertZero memory demo: AlertZero's optimizer. Not product code.
 *
 * After dreaming, adjusts what Context Engine learned from Alert Triage's decisions using what Alert
 * Triage knows and dreaming does not: which decisions an item rests on, whether they still stand,
 * when they expire, and whether a true positive contradicts them. Each rule stands in for a
 * Context Engine primitive that is missing; none decides who should own the behaviour.
 *
 * - Trust: Nightshift's confirmation rule (`statusAfterCorroboration` and the independence check in
 *   `nightshift_investigations/server/wiki/optimize.ts`). An item starts tentative and becomes
 *   established when a second approval of the decision behind it, from another Alert Triage
 *   investigation, confirms it. An approval's investigation stands in for Nightshift's distinct
 *   conversation. Approvals of different decisions never add up: two patterns that share a host or
 *   a program do not confirm each other. Stands in for a trust status and counting by source
 *   (requirements draft, needs 6 and 9).
 * - Contested: while an alert of a decision's exact pattern carries Alert Triage's true positive
 *   verdict, the items that state the decision are marked contested. It follows the verdict, not
 *   the most recent sighting, so a later approval does not clear it. Stands in for need 16.
 * - Expiry: an item's `expires_at`, which Context Engine's reads act on, is the latest expiry of the
 *   decisions it rests on. Stands in for need 12.
 * - Retraction: an item whose decisions were all revoked is retracted, unless a person edited it,
 *   which is flagged for review instead. Counter-evidence it also cites stays as its own memory.
 *   Stands in for PR #308549, which would rewrite such an item from the memories it keeps.
 *   Context Engine deletes a retracted item's relationships with it; an expiring item's
 *   relationships expire no later than the earlier of their two ends, since each states its ends.
 */

import { OPTIMIZER_ATTRIBUTES as ATTR } from '../../../common/step_types/poc_learned_knowledge_optimizer';

const SESSION_MEMORY_URI_PREFIX = 'session-memory://';
const CONVERSATION_URI_PREFIX = 'conversation://';
const RELATIONSHIP_TYPE = 'memory.relationship';
const FACT_TYPE_PREFIX = 'fact.';
const EDITED_BY_ATTRIBUTE = 'memory.edited_by';
const ESTABLISHED_AFTER_APPROVALS = 2;

type AttributeValue = string | number | boolean | string[];

export interface LearnedItem {
  id: string;
  type: string;
  title?: string;
  content?: string;
  attributes?: Record<string, unknown>;
  references?: Array<{ uri: string; relation?: string; description?: string }>;
  expires_at?: string | null;
}

/** One analyst approval of a decision, from the decision's `approvals` list. */
export interface ApprovalRecord {
  investigation_id: string;
  decided_at?: string;
}

export interface DecisionRecord {
  id: string;
  memory_id?: string;
  key_hash?: string;
  expires_at?: string;
  revoked: boolean;
  /** Oldest first. */
  approvals: ApprovalRecord[];
}

export interface PlannedUpdate {
  ki_id: string;
  attributes: Record<string, string | boolean | string[]>;
  references: Array<{ uri: string; relation?: string; description?: string }>;
  expires_at: string | null;
  reasons: string[];
}

export interface Plan {
  updates: PlannedUpdate[];
  deletes: Array<{ ki_id: string; reason: string }>;
  unchanged: number;
}

// Dreaming is told to name the decision in what it writes about an approval, and does so in items it
// writes from counter-evidence alone, such as a narrowed fact beside a person-edited one.
const DECISION_ID_PATTERN = /fp-decision-[0-9a-f]{16}/g;

const namedDecisionIds = (item: LearnedItem): string[] => [
  ...new Set(`${item.title ?? ''}\n${item.content ?? ''}`.match(DECISION_ID_PATTERN) ?? []),
];

const memoryIdsOf = (item: LearnedItem): string[] =>
  (item.references ?? [])
    .filter(({ uri }) => uri.startsWith(SESSION_MEMORY_URI_PREFIX))
    .map(({ uri }) => uri.slice(SESSION_MEMORY_URI_PREFIX.length));

const isActive = (decision: DecisionRecord, now: number): boolean =>
  !decision.revoked && decision.expires_at !== undefined && Date.parse(decision.expires_at) > now;

const sortedDates = (dates: Array<string | null | undefined>): string[] =>
  dates
    .filter((date): date is string => typeof date === 'string')
    .sort((a, b) => Date.parse(a) - Date.parse(b));

const latest = (dates: Array<string | undefined>): string | undefined => sortedDates(dates).pop();

/** The two items a relationship links, from its `memory.key` (`from|relation|to`). */
const endsOf = (item: LearnedItem): string[] => {
  const key = item.attributes?.['memory.key'];
  if (typeof key !== 'string') return [];
  const [from, , to] = key.split('|');
  return [from, to].filter(Boolean);
};

const sameValue = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b);

/** A decision's approvals, one per investigation: a re-approval in the same one adds nothing. */
const independentApprovals = ({ approvals }: DecisionRecord): ApprovalRecord[] => [
  ...new Map(approvals.map((approval) => [approval.investigation_id, approval])).values(),
];

/** A link to the Investigation behind each approval; Context Engine's knowledge page opens it. */
const approvalReferences = (decisions: DecisionRecord[]) =>
  decisions.flatMap((decision) =>
    independentApprovals(decision).map(
      ({ investigation_id: investigationId, decided_at: decidedAt }) => ({
        uri: `${CONVERSATION_URI_PREFIX}${investigationId}`,
        relation: 'relates_to',
        description: `The Alert Triage Investigation behind an approval of analyst decision ${
          decision.id
        }${decidedAt ? `, approved ${decidedAt}` : ''}.`,
      })
    )
  );

export const planAdjustments = ({
  items,
  decisions,
  truePositiveAlertsByHash,
  now,
}: {
  items: LearnedItem[];
  decisions: DecisionRecord[];
  truePositiveAlertsByHash: Map<string, string[]>;
  now: number;
}): Plan => {
  const byMemory = new Map(
    decisions.flatMap((decision) =>
      decision.memory_id ? [[decision.memory_id, decision] as const] : []
    )
  );
  const byId = new Map(decisions.map((decision) => [decision.id, decision]));
  const plan: Plan = { updates: [], deletes: [], unchanged: 0 };

  for (const item of items) {
    if (item.type === RELATIONSHIP_TYPE) continue;
    const attributes = item.attributes ?? {};
    const memoryIds = memoryIdsOf(item);
    const stated = typeof attributes.decision_id === 'string' ? attributes.decision_id : undefined;
    const named = namedDecisionIds(item);
    const behind = new Map<string, DecisionRecord>();
    for (const memoryId of memoryIds) {
      const decision = byMemory.get(memoryId);
      if (decision) behind.set(decision.id, decision);
    }
    for (const id of [...(stated ? [stated] : []), ...named]) {
      const decision = byId.get(id);
      if (decision) behind.set(id, decision);
    }
    if (behind.size === 0) continue;

    const all = [...behind.values()];
    const standing = all.filter(({ revoked }) => !revoked);
    const personEdited = attributes[EDITED_BY_ATTRIBUTE] !== undefined;
    const reasons: string[] = [];

    if (standing.length === 0 && !personEdited) {
      plan.deletes.push({
        ki_id: item.id,
        reason: `learned only from revoked decision${all.length > 1 ? 's' : ''} ${all
          .map(({ id }) => id)
          .join(', ')}`,
      });
      continue;
    }

    // Only the items that state a decision carry its contradiction: the approved pattern, which
    // names the decision, and the facts learned from its memory. Entities such as the host or the
    // user are where it happened, not what was approved.
    const statesDecision =
      stated !== undefined || named.length > 0 || item.type.startsWith(FACT_TYPE_PREFIX);
    const contestedBy = statesDecision
      ? [
          ...new Set(
            standing.flatMap(({ key_hash: hash }) =>
              hash ? (truePositiveAlertsByHash.get(hash) ?? []) : []
            )
          ),
        ]
      : [];
    const counted = standing
      .map(independentApprovals)
      .reduce<ApprovalRecord[]>((most, next) => (next.length > most.length ? next : most), []);
    const desired: Record<string, AttributeValue> = {
      [ATTR.trust]:
        standing.length === 0
          ? 'unsupported'
          : counted.length >= ESTABLISHED_AFTER_APPROVALS
            ? 'established'
            : 'tentative',
      [ATTR.trustDecisions]: standing.map(({ id }) => id).sort(),
      [ATTR.trustApprovals]: counted.map(
        ({ investigation_id: investigationId }) => investigationId
      ),
      [ATTR.contested]: contestedBy.length > 0,
      [ATTR.contestedByAlerts]: contestedBy.sort(),
      [ATTR.needsReview]: standing.length === 0 && personEdited,
    };
    const changed = Object.entries(desired).filter(
      ([key, value]) => !sameValue(attributes[key], value)
    );
    for (const [key] of changed) reasons.push(`${key} → ${JSON.stringify(desired[key])}`);

    const active = standing.filter((decision) => isActive(decision, now));
    const expiresAt =
      latest((active.length > 0 ? active : standing).map(({ expires_at: at }) => at)) ??
      item.expires_at ??
      null;
    if (!sameValue(item.expires_at ?? null, expiresAt)) reasons.push(`expires_at → ${expiresAt}`);

    const existing = item.references ?? [];
    const links = approvalReferences(standing).filter(
      ({ uri }) => !existing.some((reference) => reference.uri === uri)
    );
    if (links.length > 0) reasons.push(`linked ${links.length} decision Investigation(s)`);

    if (reasons.length === 0) {
      plan.unchanged += 1;
      continue;
    }
    plan.updates.push({
      ki_id: item.id,
      attributes: Object.fromEntries(
        Object.entries(desired).map(([key, value]) => [
          key,
          typeof value === 'number' ? String(value) : value,
        ])
      ) as PlannedUpdate['attributes'],
      references: [...existing, ...links],
      expires_at: expiresAt,
      reasons,
    });
  }

  const plannedExpiry = new Map(plan.updates.map(({ ki_id: id, expires_at: at }) => [id, at]));
  const expiryOf = (id: string): string | null | undefined =>
    plannedExpiry.has(id)
      ? plannedExpiry.get(id)
      : items.find((other) => other.id === id)?.expires_at;
  for (const item of items) {
    if (item.type !== RELATIONSHIP_TYPE) continue;
    const earliest = sortedDates(endsOf(item).map(expiryOf))[0];
    if (earliest === undefined || sameValue(item.expires_at ?? null, earliest)) continue;
    plan.updates.push({
      ki_id: item.id,
      attributes: {},
      references: item.references ?? [],
      expires_at: earliest,
      reasons: [`expires_at → ${earliest}, the earlier of its ends`],
    });
  }
  return plan;
};

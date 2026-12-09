/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRequest } from '@kbn/core/server';
import {
  createServerStepDefinition,
  type StepHandlerContext,
} from '@kbn/workflows-extensions/server';
import { TRIAGE_DECISIONS_AI_INDEX_DEST } from '../../../common/step_types/triage_decisions_index';
import {
  triageStoreFpDecisionsStepCommonDefinition,
  type StoreFpDecisionsSkipReason,
} from '../../../common/step_types/alert_triage';
import type { DecisionAutoCloseMode } from '../../alert_triage/constants';
import {
  FP_DECISION_BLOCKING_VERDICT_TAGS,
  FP_DECISION_MIN_ALERTS,
  buildDecisionDocument,
  decisionId,
  groupByStrictKey,
  readActiveDecision,
  selectDecisionKeys,
  strictKeyTag,
  type FpDecisionKind,
} from '../../alert_triage/fp_decisions';
import {
  findAlertsClosedWithoutFalsePositiveReason,
  findKeyTagsWithVerdicts,
  loadAlertsByIds,
  statusCodeOf,
} from './ports';

export interface StoreFpDecisionsStepDependencies {
  isContextEngineEnabled: (request: KibanaRequest) => Promise<boolean>;
  /** The flag mode. In `off` nothing is stored, so `off` means no decision work at all. */
  getMode: () => Promise<DecisionAutoCloseMode>;
}

const NOTHING = {
  keys_seen: 0,
  alerts_without_strict_key: 0,
  keys_below_minimum: 0,
  keys_with_other_verdicts: 0,
  keys_over_cap: 0,
  written: 0,
  failed: 0,
  decision_ids: [] as string[],
};

const MEMORY_LINK_FIELDS = ['memory_id', 'memory_user_id'] as const;

/** POC, shared-memory trust probe. One analyst approval of a decision, as the decision records it. */
export interface DecisionApproval {
  investigation_id: string;
  proposal_id: string;
  approver?: string;
  decided_at: string;
  alert_count: number;
}

/** Most approvals one decision keeps, oldest dropped first. */
const MAX_DECISION_APPROVALS = 20;

const isApproval = (value: unknown): value is DecisionApproval => {
  const approval = value as Partial<DecisionApproval> | undefined;
  return (
    typeof approval?.investigation_id === 'string' &&
    typeof approval.proposal_id === 'string' &&
    typeof approval.decided_at === 'string' &&
    Number.isFinite(Number(approval.alert_count))
  );
};

/**
 * POC, shared-memory trust probe. The approvals a decision in force carries, oldest first. A decision
 * stored before approvals were kept counts as its own one approval. A revoked or lapsed decision
 * carries none, so a later approval of its pattern starts over.
 */
const approvalsOf = (source: Record<string, unknown>, now: number): DecisionApproval[] => {
  const active = readActiveDecision({ id: '', source, now });
  if (active?.kind !== 'false_positive') return [];
  const attributes = (source.attributes ?? {}) as Record<string, unknown>;
  if (Array.isArray(attributes.approvals)) {
    return attributes.approvals
      .filter(isApproval)
      .map((approval) => ({ ...approval, alert_count: Number(approval.alert_count) }));
  }
  const own = {
    investigation_id: attributes.investigation_id,
    proposal_id: attributes.proposal_id,
    ...(typeof attributes.approver === 'string' ? { approver: attributes.approver } : {}),
    decided_at: attributes.decided_at,
    alert_count: attributes.alert_count,
  };
  return isApproval(own) ? [{ ...own, alert_count: Number(own.alert_count) }] : [];
};

interface ReplacedDecision {
  link?: Record<string, string>;
  approvals: DecisionApproval[];
}

/**
 * POC, shared-memory capture and trust probes. What a decision being replaced carries, by id: its
 * memory link, so a re-approval keeps revising one memory per decision, and its approvals, so the
 * decision keeps every approval and not only the latest. A failed read loses only these: the next
 * memory is then written new, and the decision starts with one approval.
 */
const readReplacedDecisions = async (
  es: ReturnType<StepHandlerContext['contextManager']['getScopedEsClient']>,
  index: string,
  ids: readonly string[],
  now: number
): Promise<Map<string, ReplacedDecision>> => {
  const replaced = new Map<string, ReplacedDecision>();
  try {
    const { docs } = await es.mget<Record<string, unknown>>({ index, ids: [...ids] });
    for (const doc of docs) {
      const source = 'found' in doc && doc.found ? doc._source : undefined;
      if (!source) continue;
      const attributes = (source.attributes ?? {}) as Record<string, unknown>;
      const link = Object.fromEntries(
        MEMORY_LINK_FIELDS.flatMap((field) =>
          typeof attributes[field] === 'string' ? [[field, attributes[field] as string]] : []
        )
      );
      replaced.set(doc._id, {
        ...(link.memory_id ? { link } : {}),
        approvals: approvalsOf(source, now),
      });
    }
  } catch {
    // A missing index has nothing to replace yet.
  }
  return replaced;
};

/**
 * Stores what a decided closure proposal teaches triage about later alerts. It never throws for
 * a reason the proposal could be blamed for: the review has already closed (or re-tagged) the
 * alerts by the time it runs, and a decision store that is off, denied or down must not turn a
 * finished approval into a failed run. The reason is in `skip_reason` instead.
 *
 * The write goes straight to the backing index: the Context Engine's own `createKi` step cannot
 * apply the consistency rule, and the worker's role has `index` on this index. It checks the
 * `contextEngine:enabled` setting first. The index is a dot-prefixed AI index, so Elasticsearch's
 * managed template maps the space privilege as `nested` when the first write creates it.
 */
export const getTriageStoreFpDecisionsStepDefinition = ({
  isContextEngineEnabled,
  getMode,
}: StoreFpDecisionsStepDependencies) =>
  createServerStepDefinition({
    ...triageStoreFpDecisionsStepCommonDefinition,
    handler: async ({ input, contextManager, logger }) => {
      const result = (
        skipReason: StoreFpDecisionsSkipReason,
        counts: Partial<typeof NOTHING> = {}
      ) => ({
        output: { skip_reason: skipReason, ...NOTHING, ...counts },
      });

      if ((await getMode()) === 'off') return result('off');

      // A supervised approval is automatic: nobody saw the pattern, so nobody approved it.
      if (input.outcome === 'approved' && input.autonomy === 'supervised') {
        return result('supervised');
      }

      try {
        if (!(await isContextEngineEnabled(contextManager.getFakeRequest()))) {
          return result('disabled');
        }

        // The run's own space, never an input: a decision written for another space would close its alerts.
        const { spaceId } = contextManager.getContext().workflow;
        const kind: FpDecisionKind =
          input.outcome === 'approved' ? 'false_positive' : 'do_not_propose';
        const { alerts, missingAlertIds } = await loadAlertsByIds(contextManager, input.alert_ids);
        // An unread alert may be one an analyst closed as a true positive, which would block its
        // pattern, so an approval with any alert unread stores nothing. A dismissal needs no evidence.
        if (kind === 'false_positive' && missingAlertIds.length > 0) {
          logger.warn(
            `${missingAlertIds.length} of ${input.alert_ids.length} approved alerts could not be read; no triage decision was stored`
          );
          return result('alerts_missing');
        }
        const entries = alerts.map((doc) => ({ id: String(doc._id), doc }));
        // The approval keeps earlier closures, so an alert that is already closed can be in the
        // proposal. One closed as a true positive is no evidence of a false positive, and its
        // pattern is blocked. One closed with no reason is no evidence either, but it says nothing
        // against the pattern, so it only leaves the count.
        const { closedAsOther, closedWithoutReason } =
          kind === 'false_positive'
            ? await findAlertsClosedWithoutFalsePositiveReason(
                contextManager,
                entries.map(({ id }) => id)
              )
            : { closedAsOther: [], closedWithoutReason: [] };
        const blockingIds = new Set(closedAsOther);
        // Alerts closed as another reason are left out of the grouping by `blockingIds`, so the
        // evidence filter only has the ones closed with no reason left to take out.
        const noEvidenceIds = new Set(closedWithoutReason);
        const conflictedKeys = groupByStrictKey({
          alerts: entries.filter(({ id }) => blockingIds.has(id)),
          spaceId,
        }).groups.map(({ hash }) => hash);
        // Every key the proposal has is counted, whatever its evidence: an approval whose alerts
        // were all closed with no reason has keys, and reports them below the minimum, not as
        // having none. The evidence filter only decides how many alerts a key has for the minimum.
        const grouped = groupByStrictKey({
          alerts: entries.filter(({ id }) => !blockingIds.has(id)),
          spaceId,
        });
        const { alertsWithoutStrictKey } = grouped;
        const groups = grouped.groups
          .map((group) => ({
            ...group,
            alertIds: group.alertIds.filter((id) => !noEvidenceIds.has(id)),
          }))
          .sort((a, b) => b.alertIds.length - a.alertIds.length || a.hash.localeCompare(b.hash));
        if (groups.length === 0) {
          return result('no_strict_keys', { alerts_without_strict_key: alertsWithoutStrictKey });
        }

        // The consistency rule: only keys with enough alerts can become decisions, so only those
        // are looked up. A failed lookup throws, and then nothing is written.
        const blocked = new Set<string>(conflictedKeys);
        if (kind === 'false_positive') {
          const tagToHash = new Map(
            groups
              .filter(({ alertIds }) => alertIds.length >= FP_DECISION_MIN_ALERTS)
              .map(({ hash }) => [strictKeyTag(hash), hash])
          );
          const withVerdicts = await findKeyTagsWithVerdicts(
            contextManager,
            [...tagToHash.keys()],
            FP_DECISION_BLOCKING_VERDICT_TAGS
          );
          for (const tag of withVerdicts) {
            const hash = tagToHash.get(tag);
            if (hash !== undefined) blocked.add(hash);
          }
        }

        const selection = selectDecisionKeys({ kind, groups, blocked });
        const counts = {
          keys_seen: selection.keysSeen,
          alerts_without_strict_key: alertsWithoutStrictKey,
          keys_below_minimum: selection.keysBelowMinimum,
          keys_with_other_verdicts: selection.keysWithOtherVerdicts,
          keys_over_cap: selection.keysOverCap,
        };
        if (selection.selected.length === 0) return result('none', counts);

        const now = new Date();
        const index = TRIAGE_DECISIONS_AI_INDEX_DEST.value;
        const es = contextManager.getScopedEsClient();
        const ids = selection.selected.map((group) => decisionId(kind, group.hash));
        const replaced = await readReplacedDecisions(es, index, ids, now.getTime());
        const response = await es.bulk({
          refresh: 'wait_for',
          operations: selection.selected.flatMap((group, i) => {
            const document = buildDecisionDocument({
              kind,
              group,
              provenance: {
                spaceId,
                proposalId: input.proposal_id,
                investigationId: input.investigation_id,
                approver: input.approver,
                now,
              },
            });
            const { link, approvals = [] } = replaced.get(ids[i]) ?? {};
            const approval: DecisionApproval = {
              investigation_id: input.investigation_id,
              proposal_id: input.proposal_id,
              ...(input.approver ? { approver: input.approver } : {}),
              decided_at: now.toISOString(),
              alert_count: group.alertIds.length,
            };
            return [
              // shortcut: this overwrites, so a re-approval would reset a confirmed decision to
              // `approved_via: group`. Nothing confirms decisions yet; use `create` plus an update
              // when confirmation exists.
              { index: { _index: index, _id: ids[i] } },
              {
                ...document,
                attributes: {
                  ...(document.attributes as Record<string, unknown>),
                  ...link,
                  ...(kind === 'false_positive'
                    ? { approvals: [...approvals, approval].slice(-MAX_DECISION_APPROVALS) }
                    : {}),
                },
              },
            ];
          }),
        });

        const failedItems = response.errors
          ? response.items.filter((item) => item.index?.error !== undefined)
          : [];
        const decisionIds = ids.filter((_, i) => response.items[i]?.index?.error === undefined);
        const written = selection.selected.length - failedItems.length;
        // Nothing stored is a failure, not a quiet success: a reader of `skip_reason` must see it.
        if (written === 0) {
          return result(
            failedItems.every((item) => item.index?.status === 403) ? 'denied' : 'storage_failure',
            { ...counts, failed: failedItems.length }
          );
        }
        if (failedItems.length > 0) {
          logger.warn(
            `${failedItems.length} of ${selection.selected.length} triage decisions were not stored`
          );
        }
        return result('none', {
          ...counts,
          written,
          failed: failedItems.length,
          decision_ids: decisionIds,
        });
      } catch (error) {
        logger.warn(
          `Triage decisions were not stored: ${error instanceof Error ? error.message : error}`
        );
        return result(statusCodeOf(error) === 403 ? 'denied' : 'storage_failure');
      }
    },
  });

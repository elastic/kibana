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

/**
 * POC, shared-memory capture probe. The memory link a decision being replaced carries, by id, so a
 * re-approval keeps revising one memory per decision. A failed read loses only the link: the next
 * memory is then written new.
 */
const readMemoryLinks = async (
  es: ReturnType<StepHandlerContext['contextManager']['getScopedEsClient']>,
  index: string,
  ids: readonly string[]
): Promise<Map<string, Record<string, string>>> => {
  const links = new Map<string, Record<string, string>>();
  try {
    const { docs } = await es.mget<{ attributes?: Record<string, unknown> }>({
      index,
      ids: [...ids],
      _source: MEMORY_LINK_FIELDS.map((field) => `attributes.${field}`),
    });
    for (const doc of docs) {
      const attributes = 'found' in doc && doc.found ? doc._source?.attributes : undefined;
      const link = Object.fromEntries(
        MEMORY_LINK_FIELDS.flatMap((field) =>
          typeof attributes?.[field] === 'string' ? [[field, attributes[field] as string]] : []
        )
      );
      if (link.memory_id) links.set(doc._id, link);
    }
  } catch {
    // A missing index has no links yet.
  }
  return links;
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
        const memoryLinks = await readMemoryLinks(es, index, ids);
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
            const link = memoryLinks.get(ids[i]);
            return [
              // shortcut: this overwrites, so a re-approval would reset a confirmed decision to
              // `approved_via: group`. Nothing confirms decisions yet; use `create` plus an update
              // when confirmation exists.
              { index: { _index: index, _id: ids[i] } },
              link
                ? {
                    ...document,
                    attributes: { ...(document.attributes as Record<string, unknown>), ...link },
                  }
                : document,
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory contradiction probe. Not product code.
 *
 * Alert Triage already treats its own true positive verdict on an alert of an approved pattern as
 * evidence against the approval: the decision is blocked while the verdict stands, and no new
 * decision is stored for the pattern. Nothing tells memory, so what was learned from the approval
 * keeps reading as before. This step does, from the batch that classified the alerts and as the
 * run's identity: for each active approved decision whose exact pattern a true positive of the
 * batch matches, it writes one session memory with the verdicts and what the alerts showed.
 *
 * The memory is evidence of its own, not a revision of the approval's memory, so a revoke of the
 * decision leaves it in place.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { pocRememberConflictingVerdictsStepCommonDefinition } from '../../../common/step_types/poc_triage_decision_memory';
import { TRIAGE_DECISIONS_AI_INDEX_DEST } from '../../../common/step_types/triage_decisions_index';
import { FP_DECISION_KI_TYPE, decisionId, readLifecycle } from '../../alert_triage/fp_decisions';
import { hashKey } from '../../alert_triage/key_tags';
import { PATTERN_KEY_FIELDS, buildPatternKeys } from '../../alert_triage/pattern_key';
import {
  DECISION_MEMORY_EVIDENCE_FIELDS,
  buildConflictingVerdictMemory,
  type DecisionAlert,
  type StoredDecisionDocument,
  type Verdict,
} from './build_decision_memory';

type DecisionSource = StoredDecisionDocument & {
  type?: string;
  governance?: unknown;
  attributes: StoredDecisionDocument['attributes'] & { decision?: string; space_id?: string };
};

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

/** Whether a stored decision is an approval of this space that is still in force. */
const isActiveApproval = (
  decision: DecisionSource | undefined,
  spaceId: string,
  now: number
): decision is DecisionSource =>
  decision !== undefined &&
  decision.type === FP_DECISION_KI_TYPE &&
  decision.attributes?.decision === 'false_positive' &&
  decision.attributes?.space_id === spaceId &&
  (readLifecycle(decision as unknown as Record<string, unknown>) ?? 'active') === 'active' &&
  Date.parse(decision.expires_at) > now;

export const getPocRememberConflictingVerdictsStepDefinition = ({
  getContextEngine,
}: {
  getContextEngine: () => ContextEnginePluginStart | undefined;
}) =>
  createServerStepDefinition({
    ...pocRememberConflictingVerdictsStepCommonDefinition,
    handler: async ({ input, contextManager, logger }) => {
      const contextEngine = getContextEngine();
      const request = contextManager.getFakeRequest();
      if (!contextEngine || !request) {
        throw new ExecutionError({
          type: 'ApiError',
          message: 'Context Engine or the workflow request is not available',
        });
      }
      const nothing = { memories: [], alerts_without_decision: 0, failed: [] };
      const truePositives = input.verdicts.filter(
        ({ classification }) => classification === 'true_positive'
      );
      if (truePositives.length === 0) return { output: nothing };

      const { spaceId } = contextManager.getContext().workflow;
      const alertsIndex = `.alerts-security.alerts-${spaceId}`;
      const es = contextManager.getScopedEsClient();
      const now = Date.now();

      const search = await es.search<Record<string, unknown>>({
        index: alertsIndex,
        size: truePositives.length,
        _source: [...new Set([...PATTERN_KEY_FIELDS, ...DECISION_MEMORY_EVIDENCE_FIELDS])],
        query: { ids: { values: truePositives.map(({ alert_id: alertId }) => alertId) } },
      });
      // Unread alerts and alerts with no strict key match no decision.
      let alertsWithoutDecision = truePositives.length - search.hits.hits.length;
      const alertsByDecision = new Map<string, DecisionAlert[]>();
      for (const { _id, _source } of search.hits.hits) {
        const source = _source ?? {};
        const { strict } = buildPatternKeys(source);
        if (strict === undefined) {
          alertsWithoutDecision += 1;
          continue;
        }
        const id = decisionId('false_positive', hashKey(spaceId, strict));
        alertsByDecision.set(id, [
          ...(alertsByDecision.get(id) ?? []),
          { id: String(_id), source },
        ]);
      }

      const decisions =
        alertsByDecision.size > 0
          ? await es.mget<DecisionSource>({
              index: TRIAGE_DECISIONS_AI_INDEX_DEST.value,
              ids: [...alertsByDecision.keys()],
            })
          : { docs: [] };
      const active = new Map<string, DecisionSource>();
      for (const doc of decisions.docs) {
        const source = 'found' in doc && doc.found ? doc._source : undefined;
        if (isActiveApproval(source, spaceId, now)) active.set(doc._id, source);
      }

      const verdictOf = new Map(truePositives.map((verdict) => [verdict.alert_id, verdict]));
      const memories: Array<{ decision_id: string; memory_id: string; alert_ids: string[] }> = [];
      const failed: Array<{ decision_id: string; message: string }> = [];
      const memoryClient = contextEngine.getSessionMemoryClient(request);

      for (const [id, alerts] of alertsByDecision) {
        const decision = active.get(id);
        if (!decision) {
          alertsWithoutDecision += alerts.length;
          continue;
        }
        const verdicts: Verdict[] = alerts.flatMap(({ id: alertId }) => {
          const verdict = verdictOf.get(alertId);
          return verdict
            ? [
                {
                  alertId,
                  verdict: verdict.classification,
                  confidence:
                    verdict.confidence_score === undefined
                      ? undefined
                      : String(verdict.confidence_score),
                  rationale: verdict.rationale ?? '',
                  factors: verdict.contributing_factors ?? [],
                },
              ]
            : [];
        });
        const memory = buildConflictingVerdictMemory({
          decision,
          alerts,
          verdicts,
          alertsIndex,
          classifiedAt: new Date(now).toISOString(),
          investigationId: input.investigation_id || undefined,
        });
        try {
          const { id: memoryId } = await memoryClient.remember({
            sessionId: input.investigation_id || alerts[0].id,
            aiIndexIds: input.ai_index_ids,
            content: memory.content,
            attributes: memory.attributes,
          });
          memories.push({
            decision_id: id,
            memory_id: memoryId,
            alert_ids: alerts.map(({ id: alertId }) => alertId),
          });
        } catch (error) {
          logger.warn(`No conflicting-verdict memory was written for ${id}: ${messageOf(error)}`);
          failed.push({ decision_id: id, message: messageOf(error) });
        }
      }

      return { output: { memories, alerts_without_decision: alertsWithoutDecision, failed } };
    },
  });

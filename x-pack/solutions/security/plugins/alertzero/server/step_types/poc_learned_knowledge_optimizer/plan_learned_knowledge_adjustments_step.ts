/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, AlertZero memory demo: AlertZero's optimizer. Not product code.
 *
 * Reads, as the run's identity, an AI index's learned items, the Alert Triage decisions whose
 * memories they cite with each decision's approvals, and the true positive verdicts on those
 * decisions' patterns, then plans the
 * adjustments in `plan_adjustments.ts`. It writes nothing: the workflow applies the plan with
 * Context Engine's own KI steps, so every write is recorded as that workflow's. Stands in for an
 * optimizer AlertZero would run inside dreaming once Context Engine's "flexible dreaming" exists.
 */

import type { ContextEnginePluginStart } from '@kbn/context-engine-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { pocPlanLearnedKnowledgeAdjustmentsStepCommonDefinition } from '../../../common/step_types/poc_learned_knowledge_optimizer';
import { TRIAGE_DECISIONS_AI_INDEX_DEST } from '../../../common/step_types/triage_decisions_index';
import { readLifecycle } from '../../alert_triage/fp_decisions';
import { TRIAGE_STRICT_KEY_TAG_PREFIX } from '../../alert_triage/constants';
import {
  planAdjustments,
  type ApprovalRecord,
  type DecisionRecord,
  type LearnedItem,
} from './plan_adjustments';

const MAX_ITEMS = 1000;
const MAX_DECISIONS = 200;
const TRUE_POSITIVE_TAG = 'az:true_positive';
const WORKFLOW_TAGS_FIELD = 'kibana.alert.workflow_tags';
const SESSION_MEMORY_URI_PREFIX = 'session-memory://';

type Source = Record<string, unknown>;

const attributesOf = (source: Source): Record<string, unknown> =>
  typeof source.attributes === 'object' && source.attributes !== null
    ? (source.attributes as Record<string, unknown>)
    : {};

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.length > 0 ? value : undefined;

/** A decision's approvals; one stored before Alert Triage kept them counts as its own one. */
const approvalsOf = (attributes: Record<string, unknown>): ApprovalRecord[] => {
  const listed = Array.isArray(attributes.approvals)
    ? attributes.approvals.flatMap((approval: Record<string, unknown> | null) => {
        const investigationId = text(approval?.investigation_id);
        return investigationId
          ? [{ investigation_id: investigationId, decided_at: text(approval?.decided_at) }]
          : [];
      })
    : [];
  if (listed.length > 0) return listed;
  const investigationId = text(attributes.investigation_id);
  return investigationId
    ? [{ investigation_id: investigationId, decided_at: text(attributes.decided_at) }]
    : [];
};

const tagsOf = (source: Source): string[] => {
  const tags =
    source[WORKFLOW_TAGS_FIELD] ??
    (source.kibana as { alert?: { workflow_tags?: unknown } } | undefined)?.alert?.workflow_tags;
  return Array.isArray(tags) ? tags.map(String) : [];
};

export const getPocPlanLearnedKnowledgeAdjustmentsStepDefinition = ({
  getContextEngine,
}: {
  getContextEngine: () => ContextEnginePluginStart | undefined;
}) =>
  createServerStepDefinition({
    ...pocPlanLearnedKnowledgeAdjustmentsStepCommonDefinition,
    handler: async ({ input: rawInput, contextManager }) => {
      const input =
        pocPlanLearnedKnowledgeAdjustmentsStepCommonDefinition.inputSchema.parse(rawInput);
      const contextEngine = getContextEngine();
      if (!contextEngine) {
        throw new ExecutionError({ type: 'ApiError', message: 'Context Engine is not available' });
      }
      const { spaceId } = contextManager.getContext().workflow;
      const es = contextManager.getScopedEsClient();
      const { dest } = await contextEngine.getAiIndexService().get(input.ai_index_id, spaceId);

      const itemHits = await es.search<Source>({
        index: dest.value,
        size: MAX_ITEMS,
        query: { bool: { must_not: [{ term: { 'governance.lifecycle.status': 'deleted' } }] } },
      });
      const items: LearnedItem[] = itemHits.hits.hits.map(({ _id, _source }) => {
        const source = _source ?? {};
        return {
          id: text(source.id) ?? String(_id),
          type: text(source.type) ?? '',
          title: text(source.title),
          content: text(source.content),
          attributes: attributesOf(source),
          references: Array.isArray(source.references)
            ? (source.references as LearnedItem['references'])
            : [],
          expires_at: text(source.expires_at) ?? null,
        };
      });

      const memoryIds = [
        ...new Set(
          items.flatMap(({ references }) =>
            (references ?? [])
              .filter(({ uri }) => uri.startsWith(SESSION_MEMORY_URI_PREFIX))
              .map(({ uri }) => uri.slice(SESSION_MEMORY_URI_PREFIX.length))
          )
        ),
      ];
      const statedIds = [
        ...new Set(items.flatMap(({ attributes }) => text(attributes?.decision_id) ?? [])),
      ];
      const decisionHits =
        memoryIds.length + statedIds.length === 0
          ? { hits: { hits: [] } }
          : await es.search<Source>({
              index: TRIAGE_DECISIONS_AI_INDEX_DEST.value,
              size: MAX_DECISIONS,
              ignore_unavailable: true,
              query: {
                bool: {
                  filter: [{ term: { 'attributes.space_id': spaceId } }],
                  should: [
                    ...(memoryIds.length > 0
                      ? [{ terms: { 'attributes.memory_id': memoryIds } }]
                      : []),
                    ...(statedIds.length > 0 ? [{ ids: { values: statedIds } }] : []),
                  ],
                  minimum_should_match: 1,
                },
              },
            });
      const decisions: DecisionRecord[] = decisionHits.hits.hits.map(({ _id, _source }) => {
        const source = _source ?? {};
        const attributes = attributesOf(source);
        return {
          id: text(source.id) ?? String(_id),
          memory_id: text(attributes.memory_id),
          key_hash: text(attributes.key_hash),
          expires_at: text(source.expires_at),
          revoked: readLifecycle(source) === 'deleted',
          approvals: approvalsOf(attributes),
        };
      });

      const keyTags = [
        ...new Set(
          decisions.flatMap(({ key_hash: hash }) =>
            hash ? [`${TRIAGE_STRICT_KEY_TAG_PREFIX}${hash}`] : []
          )
        ),
      ];
      const truePositiveAlertsByHash = new Map<string, string[]>();
      if (keyTags.length > 0) {
        const alertHits = await es.search<Source>({
          index: `.alerts-security.alerts-${spaceId}`,
          size: 100,
          _source: [WORKFLOW_TAGS_FIELD],
          query: {
            bool: {
              filter: [
                { terms: { [WORKFLOW_TAGS_FIELD]: keyTags } },
                { term: { [WORKFLOW_TAGS_FIELD]: TRUE_POSITIVE_TAG } },
              ],
            },
          },
        });
        for (const { _id, _source } of alertHits.hits.hits) {
          for (const tag of tagsOf(_source ?? {})) {
            if (!keyTags.includes(tag)) continue;
            const hash = tag.slice(TRIAGE_STRICT_KEY_TAG_PREFIX.length);
            truePositiveAlertsByHash.set(hash, [
              ...(truePositiveAlertsByHash.get(hash) ?? []),
              String(_id),
            ]);
          }
        }
      }

      const plan = planAdjustments({ items, decisions, truePositiveAlertsByHash, now: Date.now() });
      const summary = [
        `${items.length} items, ${decisions.length} decisions behind them (${
          decisions.filter(({ revoked }) => revoked).length
        } revoked), ${truePositiveAlertsByHash.size} contested by a true positive.`,
        `${plan.updates.length} to update, ${plan.deletes.length} to retract, ${plan.unchanged} unchanged.`,
      ].join(' ');
      return { output: { ...plan, summary } };
    },
  });

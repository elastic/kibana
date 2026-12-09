/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

/**
 * POC, shared-memory capture probe. Not product code.
 *
 * Nothing in the product turns an analyst's approval into anything Context Engine learns from. This
 * step does, from Alert Triage's own approval flow and as the run's identity (Alert Triage's service
 * account): for each decision the closure review just stored, it reads the decision, the alerts it
 * was built from and their verdict notes, and writes one session memory.
 *
 * One decision is one memory. The session memory client cannot look a memory up and does not accept
 * a caller-chosen id, so the memory id and its owner are recorded on the decision. A re-approval of
 * the same pattern overwrites the decision under the same id, and the store step carries the link
 * over, so this step revises that memory instead of writing a second one. A link to a memory that was
 * forgotten (the decision was revoked) or never written cannot be revised, and a new memory replaces it.
 */

import type { KibanaRequest } from '@kbn/core/server';
import {
  SessionMemoryNotFoundError,
  type ContextEnginePluginStart,
} from '@kbn/context-engine-plugin/server';
import { createServerStepDefinition } from '@kbn/workflows-extensions/server';
import { ExecutionError } from '@kbn/workflows/server';
import { pocRememberTriageDecisionsStepCommonDefinition } from '../../../common/step_types/poc_triage_decision_memory';
import { TRIAGE_DECISIONS_AI_INDEX_DEST } from '../../../common/step_types/triage_decisions_index';
import { FP_DECISION_KI_TYPE, readLifecycle, strictKeyTag } from '../../alert_triage/fp_decisions';
import {
  DECISION_MEMORY_EVIDENCE_FIELDS,
  buildDecisionMemory,
  parseVerdictNote,
  type DecisionAlert,
  type StoredDecisionDocument,
  type Verdict,
} from './build_decision_memory';

const NOTE_PATH = '/api/note';
// Written by the batch workflow (floor_alert_triage_batch.yaml); no TypeScript constant exists.
const TRIAGE_INVESTIGATION_TAG_PREFIX = 'az:triage_investigation:';
const NOTES_PER_CALL = 100;
const MAX_DECISION_ALERTS = 1000;

/** Where a decision records the memory written from it. */
export interface DecisionMemoryLink {
  memory_id?: string;
  memory_user_id?: string;
}

type DecisionSource = StoredDecisionDocument & {
  type?: string;
  governance?: unknown;
  attributes: StoredDecisionDocument['attributes'] & {
    decision?: string;
    key_hash?: string;
    space_id?: string;
  } & DecisionMemoryLink;
};

const isNotFound = (error: unknown): boolean =>
  (error as { statusCode?: number; meta?: { statusCode?: number } })?.meta?.statusCode === 404 ||
  (error as { statusCode?: number })?.statusCode === 404;

const messageOf = (error: unknown): string =>
  error instanceof Error ? error.message : String(error);

export const getPocRememberTriageDecisionsStepDefinition = ({
  getContextEngine,
  resolveMemoryOwner,
}: {
  getContextEngine: () => ContextEnginePluginStart | undefined;
  /** The memory key Context Engine files the caller's memories under. */
  resolveMemoryOwner: (request: KibanaRequest) => Promise<string | undefined>;
}) =>
  createServerStepDefinition({
    ...pocRememberTriageDecisionsStepCommonDefinition,
    handler: async ({ input, contextManager, logger }) => {
      const contextEngine = getContextEngine();
      const request = contextManager.getFakeRequest();
      if (!contextEngine || !request) {
        throw new ExecutionError({
          type: 'ApiError',
          message: 'Context Engine or the workflow request is not available',
        });
      }
      const { spaceId } = contextManager.getContext().workflow;
      const alertsIndex = `.alerts-security.alerts-${spaceId}`;
      const es = contextManager.getScopedEsClient();
      const memoryClient = contextEngine.getSessionMemoryClient(request);
      const owner = await resolveMemoryOwner(request);

      const readVerdicts = async (alertIds: readonly string[]): Promise<Verdict[]> => {
        const verdicts: Verdict[] = [];
        for (let i = 0; i < alertIds.length; i += NOTES_PER_CALL) {
          const query = alertIds
            .slice(i, i + NOTES_PER_CALL)
            .map((id) => `documentIds=${encodeURIComponent(id)}`)
            .join('&');
          const { body } = await contextManager.callKibanaApi<{
            notes?: Array<{ eventId?: string; note?: string }>;
          }>({ method: 'GET', path: `${NOTE_PATH}?${query}` });
          for (const { eventId, note } of body?.notes ?? []) {
            if (typeof eventId !== 'string' || typeof note !== 'string') continue;
            const verdict = parseVerdictNote(eventId, note);
            if (verdict) verdicts.push(verdict);
          }
        }
        return verdicts;
      };

      const memories: Array<{ decision_id: string; memory_id: string; revised: boolean }> = [];
      const skipped: Array<{
        decision_id: string;
        reason: 'not_found' | 'not_an_approval' | 'not_active' | 'no_alerts' | 'failed';
        message?: string;
      }> = [];

      for (const decisionId of input.decision_ids) {
        try {
          const { _source: decision } = await es
            .get<DecisionSource>({ index: TRIAGE_DECISIONS_AI_INDEX_DEST.value, id: decisionId })
            .catch((error) => {
              if (isNotFound(error)) return { _source: undefined };
              throw error;
            });
          // The run's own space only, as the store step writes it.
          if (!decision || decision.attributes?.space_id !== spaceId) {
            skipped.push({ decision_id: decisionId, reason: 'not_found' });
            continue;
          }
          if (
            decision.type !== FP_DECISION_KI_TYPE ||
            decision.attributes.decision !== 'false_positive'
          ) {
            skipped.push({ decision_id: decisionId, reason: 'not_an_approval' });
            continue;
          }
          const lifecycle = readLifecycle(decision as unknown as Record<string, unknown>);
          if (
            (lifecycle !== undefined && lifecycle !== 'active') ||
            !(Date.parse(decision.expires_at) > Date.now())
          ) {
            skipped.push({ decision_id: decisionId, reason: 'not_active' });
            continue;
          }

          const { investigation_id: investigationId, key_hash: keyHash } = decision.attributes;
          const search = await es.search<Record<string, unknown>>({
            index: alertsIndex,
            size: MAX_DECISION_ALERTS,
            _source: ['kibana.alert.uuid', ...DECISION_MEMORY_EVIDENCE_FIELDS],
            query: {
              bool: {
                filter: [
                  {
                    term: {
                      'kibana.alert.workflow_tags': `${TRIAGE_INVESTIGATION_TAG_PREFIX}${investigationId}`,
                    },
                  },
                  { term: { 'kibana.alert.workflow_tags': strictKeyTag(String(keyHash)) } },
                ],
              },
            },
          });
          const alerts: DecisionAlert[] = search.hits.hits.map(({ _id, _source }) => ({
            id: String(_id),
            source: _source ?? {},
          }));
          if (alerts.length === 0) {
            skipped.push({ decision_id: decisionId, reason: 'no_alerts' });
            continue;
          }
          const verdicts = await readVerdicts(alerts.map(({ id }) => id));
          const memory = buildDecisionMemory({ decision, alerts, verdicts, alertsIndex });

          const write = (id?: string) =>
            memoryClient.remember({
              ...(id ? { id } : {}),
              sessionId: investigationId,
              aiIndexIds: input.ai_index_ids,
              content: memory.content,
              attributes: memory.attributes,
            });
          const linked = decision.attributes.memory_id;
          // Revising needs the same owner: another identity's memory is not this caller's to revise.
          const canRevise = linked !== undefined && decision.attributes.memory_user_id === owner;
          let revised = false;
          let memoryId: string;
          if (canRevise) {
            try {
              ({ id: memoryId } = await write(linked));
              revised = true;
            } catch (error) {
              if (!(error instanceof SessionMemoryNotFoundError)) throw error;
              ({ id: memoryId } = await write());
            }
          } else {
            ({ id: memoryId } = await write());
          }

          if (memoryId !== linked || decision.attributes.memory_user_id !== owner) {
            await es.update({
              index: TRIAGE_DECISIONS_AI_INDEX_DEST.value,
              id: decisionId,
              doc: {
                attributes: {
                  memory_id: memoryId,
                  ...(owner ? { memory_user_id: owner } : {}),
                },
              },
              refresh: 'wait_for',
            });
          }
          memories.push({ decision_id: decisionId, memory_id: memoryId, revised });
        } catch (error) {
          logger.warn(`No memory was written for decision ${decisionId}: ${messageOf(error)}`);
          skipped.push({ decision_id: decisionId, reason: 'failed', message: messageOf(error) });
        }
      }

      return { output: { memories, skipped } };
    },
  });

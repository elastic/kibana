/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { useQuery } from '@kbn/react-query';
import type {
  AutoSetupAutomation,
  AutoSetupOutput,
  AutoSetupRule,
} from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../hooks/use_kibana';
import { useFetchAutomations } from '../automations/use_automations';

const POLL_INTERVAL_MS = 3_000;
const LLM_CONNECTOR_TYPES = ['.gen-ai', '.bedrock', '.gemini', '.inference'];
const WEEKDAYS = [1, 2, 3, 4, 5];
const MAX_EXISTING_ITEMS = 100;

export interface AutoSetupConnector {
  id: string;
  name: string;
}

export type ItemResult =
  | { status: 'success' }
  | { status: 'error'; message: string }
  | { status: 'skipped'; message: string };

export interface ApplyInput {
  rules: Array<{ key: string; rule: AutoSetupRule }>;
  automations: Array<{ key: string; automation: AutoSetupAutomation; connectorId: string }>;
  quotas?: AutoSetupOutput['quotas'];
  uncreatedRuleNames: string[];
}

const toMessage = (error: unknown): string => {
  if (isHttpFetchError(error)) {
    const { body } = error;
    if (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string') {
      return body.message;
    }
  }
  return error instanceof Error ? error.message : String(error);
};

export const useAutoSetup = () => {
  const { http, nightshiftInvestigations } = useKibana().services;
  const investigationsClient = nightshiftInvestigations?.investigationsClient;
  const rulesQuery = useQuery({
    queryKey: ['nightshift.autoSetup.existingRules'],
    queryFn: () =>
      http.get<{ data: Array<{ name: string }> }>('/api/alerting/rules/_find', {
        query: { per_page: MAX_EXISTING_ITEMS, fields: ['name'] },
      }),
  });
  const automationsQuery = useFetchAutomations();
  const [connectors, setConnectors] = useState<AutoSetupConnector[]>();
  const [executionId, setExecutionId] = useState<string>();
  const [startError, setStartError] = useState<string>();
  const started = useRef(false);

  useEffect(() => {
    http
      .get<
        Array<AutoSetupConnector & { connector_type_id: string; config?: { taskType?: string } }>
      >('/api/actions/connectors')
      .then((all) =>
        setConnectors(
          all.filter(
            ({ connector_type_id: typeId, config }) =>
              LLM_CONNECTOR_TYPES.includes(typeId) &&
              (typeId !== '.inference' || config?.taskType === 'chat_completion')
          )
        )
      )
      .catch((error) => setStartError(toMessage(error)));
  }, [http]);

  const existingRules = rulesQuery.data?.data;
  const existingAutomations = automationsQuery.data?.automations;
  const isContextReady =
    existingRules !== undefined && existingAutomations !== undefined && connectors !== undefined;

  useEffect(() => {
    if (!isContextReady || !investigationsClient || started.current) return;
    started.current = true;
    const existing = JSON.stringify({
      rules: existingRules.slice(0, MAX_EXISTING_ITEMS).map(({ name }) => name.slice(0, 100)),
      automations: existingAutomations
        .slice(0, MAX_EXISTING_ITEMS)
        .map(({ name, trigger }) => ({ name: name.slice(0, 100), trigger })),
      connectors: connectors.map(({ name }) => name),
    });
    investigationsClient
      .fetch('POST /internal/nightshift/auto_setup', {
        signal: null,
        params: { body: { existing } },
      })
      .then(({ execution_id: id }) => setExecutionId(id))
      .catch((error) => setStartError(toMessage(error)));
  }, [isContextReady, investigationsClient, existingRules, existingAutomations, connectors]);

  const query = useQuery({
    queryKey: ['nightshift.autoSetup', executionId],
    enabled: executionId !== undefined && investigationsClient != null,
    queryFn: ({ signal }) => {
      if (!investigationsClient) throw new Error('Nightshift investigations plugin is unavailable');
      return investigationsClient.fetch('GET /internal/nightshift/auto_setup', {
        signal: signal ?? null,
        params: { query: { executionId } },
      });
    },
    refetchInterval: (data, { state }) => {
      const status = data?.execution?.status;
      return state.status === 'error' || (status && status !== 'running')
        ? false
        : POLL_INTERVAL_MS;
    },
  });

  const execution = query.data?.execution;
  const failure =
    startError ??
    (rulesQuery.isError ? toMessage(rulesQuery.error) : undefined) ??
    (automationsQuery.isError ? toMessage(automationsQuery.error) : undefined) ??
    (query.isError ? toMessage(query.error) : undefined) ??
    (execution?.status === 'failed' ? (execution.error ?? 'The analysis failed') : undefined);

  return {
    connectors: connectors ?? [],
    suggestions: execution?.status === 'succeeded' ? execution.suggestions : undefined,
    error: failure,
  };
};

const toTriggerRow = ({ triggerKind, ruleNames, schedulePreset, time }: AutoSetupAutomation) => {
  if (triggerKind === 'alert') return { kind: 'alert' as const, ruleNames };
  if (schedulePreset === 'hourly') return { kind: 'schedule' as const, schedulePreset };
  if (schedulePreset === 'daily') return { kind: 'schedule' as const, schedulePreset, time };
  return { kind: 'schedule' as const, schedulePreset, time, daysOfWeek: WEEKDAYS };
};

export const useApplyAutoSetup = () => {
  const { http, nightshiftInvestigations } = useKibana().services;
  const investigationsClient = nightshiftInvestigations?.investigationsClient;
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  const [isApplying, setIsApplying] = useState(false);

  const apply = useCallback(
    async ({ rules, automations, quotas, uncreatedRuleNames }: ApplyInput) => {
      if (!investigationsClient) return;
      setIsApplying(true);
      const record = (key: string, result: ItemResult) =>
        setResults((previous) => ({ ...previous, [key]: result }));
      const failedRuleNames = new Set<string>(uncreatedRuleNames);

      for (const { key, rule } of rules) {
        try {
          await http.post('/api/alerting/rule', {
            body: JSON.stringify({
              name: rule.name,
              rule_type_id: '.es-query',
              consumer: 'alerts',
              enabled: true,
              tags: ['nightshift'],
              schedule: { interval: '5m' },
              params: {
                searchType: 'esQuery',
                index: [rule.index],
                timeField: rule.timeField,
                esQuery: rule.esQuery,
                size: 100,
                threshold: [rule.threshold],
                thresholdComparator: '>',
                timeWindowSize: rule.timeWindowSize,
                timeWindowUnit: rule.timeWindowUnit,
                excludeHitsFromPreviousRun: true,
                aggType: 'count',
                groupBy: 'all',
              },
            }),
          });
          record(key, { status: 'success' });
        } catch (error) {
          failedRuleNames.add(rule.name);
          record(key, { status: 'error', message: toMessage(error) });
        }
      }

      for (const { key, automation, connectorId } of automations) {
        const failedDependency =
          automation.triggerKind === 'alert'
            ? automation.ruleNames.find((name) => failedRuleNames.has(name))
            : undefined;
        if (failedDependency !== undefined) {
          record(key, { status: 'skipped', message: failedDependency });
          continue;
        }
        try {
          await investigationsClient.fetch('POST /internal/nightshift/automations', {
            signal: null,
            params: {
              body: {
                name: automation.name,
                description: automation.description,
                isEnabled: true,
                trigger: { rows: [toTriggerRow(automation)] },
                execution: {
                  promptTemplate: automation.promptTemplate,
                  reasoningMode: automation.reasoningMode,
                  connectorId,
                },
                completions: [],
                runtime: {
                  dailyDispatchLimit: automation.dailyDispatchLimit,
                  timeoutSeconds: automation.timeoutSeconds,
                  dedupeWindowSeconds: automation.dedupeWindowSeconds,
                  overlapPolicy: automation.overlapPolicy,
                },
              },
            },
          });
          record(key, { status: 'success' });
        } catch (error) {
          record(key, { status: 'error', message: toMessage(error) });
        }
      }

      if (quotas) {
        try {
          await investigationsClient.fetch('PUT /internal/nightshift/investigation_quotas', {
            signal: null,
            params: { body: { limits: quotas } },
          });
          record('quotas', { status: 'success' });
        } catch (error) {
          record('quotas', { status: 'error', message: toMessage(error) });
        }
      }
      setIsApplying(false);
    },
    [http, investigationsClient]
  );

  return { apply, results, isApplying };
};

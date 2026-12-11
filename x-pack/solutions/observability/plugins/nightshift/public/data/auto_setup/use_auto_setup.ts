/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { isHttpFetchError } from '@kbn/core-http-browser';
import { NIGHTSHIFT_APP_ID, OBSERVABILITY_OVERVIEW_APP_ID } from '@kbn/deeplinks-observability';
import { useQuery, useQueryClient } from '@kbn/react-query';
import type {
  AutoSetupAutomation,
  AutoSetupChange,
  AutoSetupOutput,
  AutoSetupRule,
} from '@kbn/nightshift-investigations-plugin/common';
import { useKibana } from '../../hooks/use_kibana';
import { AUTOMATIONS_QUERY_KEY, AUTO_SETUP_RULES_QUERY_KEY } from '../query_keys';
import { useFetchAutomations } from '../automations/use_automations';
import { useInvestigationQuotas } from '../run_quotas/use_investigation_quotas';

const POLL_INTERVAL_MS = 3_000;
const WEEKDAYS = [1, 2, 3, 4, 5];
const MAX_EXISTING_ITEMS = 40;

export type ItemResult =
  | { status: 'success'; href?: string }
  | { status: 'error'; message: string }
  | { status: 'skipped'; message: string };

export interface ApplyInput {
  rules: Array<{ key: string; rule: AutoSetupRule }>;
  automations: Array<{ key: string; automation: AutoSetupAutomation }>;
  changes: Array<{ key: string; change: AutoSetupChange }>;
  quotas?: AutoSetupOutput['quotas'];
  uncreatedRuleNames: string[];
}

const toLimits = ({
  automatic_investigation,
  manual_investigation,
  total_investigation,
}: AutoSetupOutput['quotas']) => ({
  automatic_investigation,
  manual_investigation,
  total_investigation,
});

export interface ExistingRule {
  id: string;
  name: string;
  enabled: boolean;
  params: {
    index?: string[];
    esQuery?: string;
    threshold?: number[];
    timeWindowSize?: number;
    timeWindowUnit?: string;
  };
}

const toExistingRule = ({ id, name, enabled, params }: ExistingRule) => ({
  id,
  name: name.slice(0, 100),
  enabled,
  index: params.index,
  query: params.esQuery?.slice(0, 300),
  threshold: params.threshold?.[0],
  window: params.timeWindowSize ? `${params.timeWindowSize}${params.timeWindowUnit}` : undefined,
});

const toMessage = (error: unknown): string => {
  if (isHttpFetchError(error)) {
    const { body } = error;
    if (body && typeof body === 'object' && 'message' in body && typeof body.message === 'string') {
      return body.message;
    }
  }
  return error instanceof Error ? error.message : String(error);
};

const useExistingRules = ({ enabled = true }: { enabled?: boolean } = {}) => {
  const { http } = useKibana().services;
  return useQuery({
    queryKey: AUTO_SETUP_RULES_QUERY_KEY,
    enabled,
    queryFn: () =>
      http.get<{ data: ExistingRule[] }>('/api/alerting/rules/_find', {
        query: { per_page: MAX_EXISTING_ITEMS },
      }),
  });
};

export const useHasExistingSetup = ({ enabled }: { enabled: boolean }) => {
  const rules = useExistingRules({ enabled });
  const automations = useFetchAutomations({ enabled });
  return Boolean(rules.data?.data.length || automations.data?.automations.length);
};

export const useAutoSetup = () => {
  const { nightshiftInvestigations } = useKibana().services;
  const investigationsClient = nightshiftInvestigations?.investigationsClient;
  const rulesQuery = useExistingRules();
  const automationsQuery = useFetchAutomations();
  const quotasQuery = useInvestigationQuotas();
  const [executionId, setExecutionId] = useState<string>();
  const [startError, setStartError] = useState<string>();
  const started = useRef(false);

  const existingRules = rulesQuery.data?.data;
  const existingAutomations = automationsQuery.data?.automations;
  const existingLimits = quotasQuery.data?.limits;
  const isContextReady =
    existingRules !== undefined &&
    existingAutomations !== undefined &&
    !rulesQuery.isFetching &&
    !automationsQuery.isFetching &&
    (quotasQuery.data !== undefined || quotasQuery.isError);
  const isReview = Boolean(existingRules?.length || existingAutomations?.length);

  useEffect(() => {
    if (!isContextReady || !investigationsClient || started.current) return;
    started.current = true;
    const existing = JSON.stringify({
      rules: existingRules.slice(0, MAX_EXISTING_ITEMS).map(toExistingRule),
      automations: existingAutomations
        .slice(0, MAX_EXISTING_ITEMS)
        .map(({ id, name, trigger, execution, runtime, isEnabled }) => ({
          id,
          name: name.slice(0, 100),
          enabled: isEnabled,
          trigger,
          prompt: execution?.promptTemplate?.slice(0, 300),
          dailyDispatchLimit: runtime?.dailyDispatchLimit,
        })),
      limits: existingLimits,
    });
    investigationsClient
      .fetch('POST /internal/nightshift/auto_setup', {
        signal: null,
        params: { body: { existing } },
      })
      .then(({ execution_id: id }) => setExecutionId(id))
      .catch((error) => setStartError(toMessage(error)));
  }, [isContextReady, investigationsClient, existingRules, existingAutomations, existingLimits]);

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
    suggestions: execution?.status === 'succeeded' ? execution.suggestions : undefined,
    isReview,
    existing: { rules: existingRules ?? [], automations: existingAutomations ?? [] },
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
  const { http, application, nightshiftInvestigations } = useKibana().services;
  const investigationsClient = nightshiftInvestigations?.investigationsClient;
  const queryClient = useQueryClient();
  const [results, setResults] = useState<Record<string, ItemResult>>({});
  const [isApplying, setIsApplying] = useState(false);

  const applyChange = useCallback(
    async ({
      kind,
      id,
      action,
      threshold,
      timeWindowSize,
      timeWindowUnit,
      esQuery,
      promptTemplate,
      dailyDispatchLimit,
    }: AutoSetupChange) => {
      if (!investigationsClient) return;
      if (kind === 'rule') {
        const path = `/api/alerting/rule/${encodeURIComponent(id)}`;
        if (action === 'delete') {
          await http.delete(path);
          return;
        }
        if (action === 'disable') {
          await http.post(`${path}/_disable`);
          return;
        }
        const current = await http.get<{
          name: string;
          tags: string[];
          schedule: { interval: string };
          params: Record<string, unknown>;
          actions: Array<Record<string, unknown>>;
        }>(path);
        await http.put(path, {
          body: JSON.stringify({
            name: current.name,
            tags: current.tags,
            schedule: current.schedule,
            actions: current.actions.map(
              ({ group, id: actionId, params, frequency, uuid, alerts_filter: alertsFilter }) => ({
                group,
                id: actionId,
                params,
                frequency,
                uuid,
                alerts_filter: alertsFilter,
              })
            ),
            params: {
              ...current.params,
              ...(threshold === undefined ? {} : { threshold: [threshold] }),
              ...(timeWindowSize === undefined ? {} : { timeWindowSize }),
              ...(timeWindowUnit === undefined ? {} : { timeWindowUnit }),
              ...(esQuery === undefined ? {} : { esQuery }),
            },
          }),
        });
        return;
      }
      if (action === 'delete') {
        await investigationsClient.fetch('DELETE /internal/nightshift/automations/{id}', {
          signal: null,
          params: { path: { id } },
        });
        return;
      }
      if (action === 'disable') {
        await investigationsClient.fetch('PUT /internal/nightshift/automations/{id}', {
          signal: null,
          params: { path: { id }, body: { isEnabled: false } },
        });
        return;
      }
      const current = await investigationsClient.fetch(
        'GET /internal/nightshift/automations/{id}',
        {
          signal: null,
          params: { path: { id } },
        }
      );
      await investigationsClient.fetch('PUT /internal/nightshift/automations/{id}', {
        signal: null,
        params: {
          path: { id },
          body: {
            ...(promptTemplate === undefined
              ? {}
              : { execution: { ...current.execution, promptTemplate } }),
            ...(dailyDispatchLimit === undefined
              ? {}
              : { runtime: { ...current.runtime, dailyDispatchLimit } }),
          },
        },
      });
    },
    [http, investigationsClient]
  );

  const apply = useCallback(
    async ({ rules, automations, changes, quotas, uncreatedRuleNames }: ApplyInput) => {
      if (!investigationsClient) return;
      setIsApplying(true);
      const record = (key: string, result: ItemResult) =>
        setResults((previous) => ({ ...previous, [key]: result }));
      const failedRuleNames = new Set<string>(uncreatedRuleNames);

      for (const { key, rule } of rules) {
        try {
          const { id } = await http.post<{ id: string }>('/api/alerting/rule', {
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
          record(key, {
            status: 'success',
            href: application.getUrlForApp(OBSERVABILITY_OVERVIEW_APP_ID, {
              path: `/alerts/rules/${encodeURIComponent(id)}`,
            }),
          });
        } catch (error) {
          failedRuleNames.add(rule.name);
          record(key, { status: 'error', message: toMessage(error) });
        }
      }

      for (const { key, change } of changes) {
        try {
          await applyChange(change);
          record(key, { status: 'success' });
        } catch (error) {
          record(key, { status: 'error', message: toMessage(error) });
        }
      }

      for (const { key, automation } of automations) {
        const failedDependency =
          automation.triggerKind === 'alert'
            ? automation.ruleNames.find((name) => failedRuleNames.has(name))
            : undefined;
        if (failedDependency !== undefined) {
          record(key, { status: 'skipped', message: failedDependency });
          continue;
        }
        try {
          const { id } = await investigationsClient.fetch('POST /internal/nightshift/automations', {
            signal: null,
            params: {
              body: {
                name: automation.name,
                description: automation.description,
                isEnabled: true,
                trigger: { rows: [toTriggerRow(automation)] },
                execution: {
                  promptTemplate: automation.promptTemplate,
                },
                completions: [],
                runtime: {
                  dailyDispatchLimit: automation.dailyDispatchLimit,
                },
              },
            },
          });
          record(key, {
            status: 'success',
            href: application.getUrlForApp(NIGHTSHIFT_APP_ID, {
              path: `/automations/${encodeURIComponent(id)}`,
            }),
          });
        } catch (error) {
          record(key, { status: 'error', message: toMessage(error) });
        }
      }

      if (quotas) {
        try {
          await investigationsClient.fetch('PUT /internal/nightshift/investigation_quotas', {
            signal: null,
            params: { body: { limits: toLimits(quotas) } },
          });
          record('quotas', { status: 'success' });
        } catch (error) {
          record('quotas', { status: 'error', message: toMessage(error) });
        }
      }
      await Promise.all([
        queryClient.invalidateQueries(AUTO_SETUP_RULES_QUERY_KEY),
        queryClient.invalidateQueries(AUTOMATIONS_QUERY_KEY),
      ]);
      setIsApplying(false);
    },
    [http, application, investigationsClient, applyChange, queryClient]
  );

  return { apply, results, isApplying };
};

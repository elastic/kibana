/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { AppHeaderBadge } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';
import type { WorkflowDetailDto } from '@kbn/workflows';
import { useWorkflowsApi } from '@kbn/workflows-ui';

const resetTime = new Intl.DateTimeFormat(i18n.getLocale(), {
  timeZone: 'UTC',
  month: 'short',
  day: 'numeric',
  hour: '2-digit',
  minute: '2-digit',
  timeZoneName: 'short',
});

export const useTriggerQuotaBadges = (
  workflowId: string | undefined,
  workflow: WorkflowDetailDto | undefined,
  canReadExecution: boolean
): AppHeaderBadge[] => {
  const api = useWorkflowsApi();
  const ids =
    canReadExecution &&
    workflowId &&
    workflow?.id === workflowId &&
    workflow.definition?.triggers?.some((trigger) => trigger.quota)
      ? [workflowId]
      : [];
  const enabled = ids.length > 0;
  const { data, isError } = useQuery({
    queryKey: ['workflows', workflowId, 'quotas'],
    enabled,
    queryFn: ({ signal }) => api.getTriggerQuotaUsage({ ids, signal }),
    refetchInterval: 30_000,
  });

  return useMemo<AppHeaderBadge[]>(() => {
    if (!enabled || !workflowId) {
      return [];
    }
    if (isError) {
      return [
        {
          label: i18n.translate('workflows.workflowDetailHeader.quotaUnavailable', {
            defaultMessage: 'Quota usage unavailable',
          }),
          color: 'warning',
        },
      ];
    }
    return (data?.[workflowId] ?? []).map<AppHeaderBadge>(
      ({ key, used, max, window, resetsAt }) => ({
        label: i18n.translate('workflows.workflowDetailHeader.quotaUsage', {
          defaultMessage: 'Quota: {used} / {max} ({key})',
          values: { used, max, key },
        }),
        color: used >= max ? 'warning' : 'hollow',
        tooltip: i18n.translate('workflows.workflowDetailHeader.quotaUsageTooltip', {
          defaultMessage: '{key}: {used} / {max} runs per {window}. Resets at {reset}.',
          values: { key, used, max, window, reset: resetTime.format(new Date(resetsAt)) },
        }),
        'data-test-subj': 'workflowTriggerQuotaUsage',
      })
    );
  }, [enabled, workflowId, data, isError]);
};

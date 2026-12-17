/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import {
  ALERT_REASON,
  ALERT_RULE_NAME,
  ALERT_SEVERITY,
  ALERT_START,
  ALERT_STATUS,
  ALERT_STATUS_ACTIVE,
  ALERT_UUID,
  OBSERVABILITY_RULE_TYPE_IDS,
  STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
} from '@kbn/rule-data-utils';
import { useKibana } from '../../../hooks/use_kibana';

/** The authorized RAC alerts search, so Kibana alerting RBAC decides what the user sees. */
const RAC_ALERTS_FIND_PATH = '/internal/rac/alerts/find';

/** The rule types an alert investigation can resolve (`alert_snapshot.ts` on the server). */
const INVESTIGABLE_RULE_TYPE_IDS = [
  ...OBSERVABILITY_RULE_TYPE_IDS,
  ...STACK_RULE_TYPE_IDS_SUPPORTED_BY_OBSERVABILITY,
];

const ACTIVE_ALERTS_PAGE_SIZE = 20;

const REFETCH_INTERVAL_MS = 60_000;

export const HOMEPAGE_V2_ACTIVE_ALERTS_QUERY_KEY = ['nightshift.homepageV2.activeAlerts'] as const;

export interface ActiveAlert {
  /** `kibana.alert.uuid`, the id an `alert` investigation subject takes. */
  id: string;
  ruleName?: string;
  reason?: string;
  severity?: string;
  startedAt?: string;
}

interface RacFindResponse {
  hits: { hits: Array<{ _source?: Record<string, unknown> }> };
}

const asString = (value: unknown): string | undefined => {
  const first = Array.isArray(value) ? value[0] : value;
  return typeof first === 'string' ? first : undefined;
};

const toActiveAlert = (source: Record<string, unknown>): ActiveAlert | undefined => {
  const id = asString(source[ALERT_UUID]);
  if (!id) {
    return undefined;
  }
  return {
    id,
    ruleName: asString(source[ALERT_RULE_NAME]),
    reason: asString(source[ALERT_REASON]),
    severity: asString(source[ALERT_SEVERITY]),
    startedAt: asString(source[ALERT_START]),
  };
};

/** The most recently started active classic alerts that Nightshift can investigate. */
export const useActiveAlerts = () => {
  const { http } = useKibana().services;

  return useQuery({
    queryKey: [...HOMEPAGE_V2_ACTIVE_ALERTS_QUERY_KEY, http.basePath.get()],
    queryFn: async ({ signal }): Promise<ActiveAlert[]> => {
      const response = await http.post<RacFindResponse>(RAC_ALERTS_FIND_PATH, {
        body: JSON.stringify({
          rule_type_ids: INVESTIGABLE_RULE_TYPE_IDS,
          query: { bool: { filter: [{ term: { [ALERT_STATUS]: ALERT_STATUS_ACTIVE } }] } },
          sort: [{ [ALERT_START]: { order: 'desc' } }],
          size: ACTIVE_ALERTS_PAGE_SIZE,
          track_total_hits: false,
          _source: [ALERT_UUID, ALERT_RULE_NAME, ALERT_REASON, ALERT_SEVERITY, ALERT_START],
        }),
        signal,
      });
      return response.hits.hits.flatMap(({ _source: source }) => {
        const alert = source ? toActiveAlert(source) : undefined;
        return alert ? [alert] : [];
      });
    },
    refetchInterval: REFETCH_INTERVAL_MS,
    retry: false,
  });
};

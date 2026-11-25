/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { fetchQueryAlerts } from '../../../detections/containers/detection_engine/alerts/api';

const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type AlertSeverity = (typeof SEVERITIES)[number];

export interface AlertRuleGroup {
  name: string;
  count: number;
  severity: AlertSeverity;
}

interface Bucket {
  key: string;
  doc_count: number;
}
interface Aggs {
  rules: { buckets: Array<Bucket & { severities: { buckets: Bucket[] } }> };
}

/** Open alerts of an entity's records, grouped by rule, most alerts first. */
export const useEntityAlertGroups = (euids: string[]) =>
  useQuery({
    queryKey: ['eaVisionAlertGroups', euids],
    enabled: euids.length > 0,
    queryFn: async ({ signal }) => {
      const response = await fetchQueryAlerts<unknown, Aggs>({
        signal,
        query: {
          size: 0,
          track_total_hits: true,
          query: {
            bool: {
              filter: [
                { terms: { 'kibana.alert.entity.id': euids } },
                { terms: { 'kibana.alert.workflow_status': ['open', 'acknowledged'] } },
              ],
            },
          },
          aggs: {
            rules: {
              terms: { field: 'kibana.alert.rule.name', size: 10 },
              aggs: { severities: { terms: { field: 'kibana.alert.severity', size: 4 } } },
            },
          },
        },
      });
      const total = response.hits.total.value;
      const groups: AlertRuleGroup[] = (response.aggregations?.rules.buckets ?? []).map(
        (bucket) => {
          const found = bucket.severities.buckets.map(({ key }) => key);
          return {
            name: bucket.key,
            count: bucket.doc_count,
            severity: SEVERITIES.find((s) => found.includes(s)) ?? 'low',
          };
        }
      );
      return { total, groups };
    },
  });

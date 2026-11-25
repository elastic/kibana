/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useQuery } from '@kbn/react-query';
import { fetchQueryAlerts } from '../../../../detections/containers/detection_engine/alerts/api';
import type { AlertSeverity } from '../../../pages/risk_landscape/use_entity_alert_groups';

export interface SpotlightAlert {
  id: string;
  index: string;
  rule: string;
  severity: AlertSeverity;
  timestamp?: string;
}

interface Hit {
  fields?: Record<string, string[] | undefined>;
}

const SEVERITIES: AlertSeverity[] = ['critical', 'high', 'medium', 'low'];
const MAX_ALERTS = 100;

/** The open alerts of an entity's records one by one, the riskiest first, then the newest. */
export const useEntityAlerts = (euids: string[]) =>
  useQuery({
    queryKey: ['eaVisionEntityAlerts', euids],
    enabled: euids.length > 0,
    queryFn: async ({ signal }) => {
      const response = await fetchQueryAlerts<Hit, unknown>({
        signal,
        query: {
          size: MAX_ALERTS,
          _source: false,
          fields: ['kibana.alert.rule.name', 'kibana.alert.severity', '@timestamp'],
          sort: [
            { 'kibana.alert.risk_score': { order: 'desc' } },
            { '@timestamp': { order: 'desc' } },
          ],
          query: {
            bool: {
              filter: [
                { terms: { 'kibana.alert.entity.id': euids } },
                { terms: { 'kibana.alert.workflow_status': ['open', 'acknowledged'] } },
              ],
            },
          },
        },
      });
      return response.hits.hits.map((hit): SpotlightAlert => {
        const severity = hit.fields?.['kibana.alert.severity']?.[0] as AlertSeverity;
        return {
          id: hit._id as string,
          index: hit._index,
          rule: hit.fields?.['kibana.alert.rule.name']?.[0] ?? 'Alert',
          severity: SEVERITIES.includes(severity) ? severity : 'low',
          timestamp: hit.fields?.['@timestamp']?.[0],
        };
      });
    },
  });

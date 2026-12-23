/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { i18n } from '@kbn/i18n';
import type { ServiceGroupingSource, ServiceMapGrouping } from '../../../../common/service_map';

/**
 * Count line for the map, e.g. "20 services in 3 groups, by name prefix".
 *
 * - `source` is the strategy the map is grouped by. Returns `undefined` when
 *   `grouping.strategies` has no strategy with that source.
 * - `serviceCount` is `grouping.services.length` from the payload (every service
 *   the server assigned), not how many service/group nodes are on the graph.
 * - `drawnGroupCount` is how many groups were actually drawn, closed ones and open
 *   ones (a box around their members). Groups of 1 stay service nodes, so they
 *   don't count.
 */
export function formatServiceGroupingCountLine(
  grouping: ServiceMapGrouping,
  source: ServiceGroupingSource,
  drawnGroupCount: number
): string | undefined {
  if (!grouping.strategies.some((strategy) => strategy.source === source)) {
    return undefined;
  }

  return i18n.translate('xpack.apm.serviceMap.groupingCountLine', {
    defaultMessage:
      '{serviceCount} {serviceCount, plural, one {service} other {services}} in {groupCount} {groupCount, plural, one {group} other {groups}}, by {groupingBy}',
    values: {
      serviceCount: grouping.services.length,
      groupCount: drawnGroupCount,
      groupingBy: formatServiceGroupingSource(source),
    },
  });
}

function formatServiceGroupingSource(source: ServiceGroupingSource): string {
  switch (source) {
    case 'calls':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.calls', {
        defaultMessage: 'calls between services',
      });
    case 'service.namespace':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.serviceNamespace', {
        defaultMessage: 'service.namespace',
      });
    case 'kubernetes.namespace':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.kubernetesNamespace', {
        defaultMessage: 'kubernetes.namespace',
      });
    case 'namePrefix':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.namePrefix', {
        defaultMessage: 'name prefix',
      });
    case 'savedGroups':
      return i18n.translate('xpack.apm.serviceMap.groupingSource.savedGroups', {
        defaultMessage: 'service groups',
      });
  }
}

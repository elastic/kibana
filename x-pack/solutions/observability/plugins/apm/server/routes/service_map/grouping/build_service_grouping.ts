/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttributeGroupingSource,
  ServiceGroupingPartition,
  ServiceGroupingStrategy,
  ServiceMapGrouping,
} from '@kbn/apm-types';
import type { ServiceMapSpan } from '../../../../common/service_map/types';
import type { ServiceCallGraph } from '../get_service_call_graph';
import type {
  ServiceGroupingAttributes,
  ServiceGroupingAttributeValues,
} from '../get_service_grouping_attributes';
import { getCallGraphEdges } from './call_graph_edges';
import { chooseAutomaticGroupingStrategy } from './choose_automatic_grouping_strategy';
import { NAME_PREFIX_MIN_GROUPS } from './constants';
import { groupServicesByAttribute } from './group_services_by_attribute';
import { groupServicesByCalls } from './group_services_by_calls';
import { groupServicesByNamePrefix } from './group_services_by_name_prefix';
import { groupServicesBySavedGroups } from './group_services_by_saved_groups';
import { matchCallGraphToServices } from './match_service_call_graph';
import { scoreGroupingStrategy } from './score_grouping_strategy';

/** The attributes services are grouped by, in the order their strategies are listed. */
const ATTRIBUTE_STRATEGIES: ReadonlyArray<{
  source: AttributeGroupingSource;
  readValue: (values: ServiceGroupingAttributeValues) => string | undefined;
}> = [
  { source: 'service.namespace', readValue: ({ serviceNamespace }) => serviceNamespace },
  { source: 'kubernetes.namespace', readValue: ({ kubernetesNamespace }) => kubernetesNamespace },
];

/**
 * Every grouping the map can show. `services` is the sorted list from `getMapServices`, and every
 * strategy's assignment indexes it.
 *
 * Services are grouped by their calls, by the saved service groups they match when any of them
 * matches one, by each attribute in `ATTRIBUTE_STRATEGIES` that any of them sets, and by a prefix
 * of their name when that finds at least `NAME_PREFIX_MIN_GROUPS` groups. Every strategy is
 * scored on the same calls, and `chooseAutomaticGroupingStrategy` picks the one shown
 * automatically. With no calls between the map's services, every service is in the not connected
 * group, which tells the user calls are missing rather than hiding the grouping.
 */
export function buildServiceGrouping({
  callGraph,
  spans,
  services,
  attributes,
}: {
  callGraph: ServiceCallGraph;
  spans: readonly ServiceMapSpan[];
  services: readonly string[];
  /** Labels of the drawn services. Missing when they could not be read. */
  attributes?: ServiceGroupingAttributes;
}): Omit<ServiceMapGrouping, 'services'> {
  const matched = matchCallGraphToServices({ callGraph, spans, serviceNames: services });
  const { edges, stats } = getCallGraphEdges({ callGraph: matched, services });
  const partitions: ServiceGroupingPartition[] = [groupServicesByCalls({ services, edges, stats })];

  const savedGroupsOf = (service: string) => attributes?.[service]?.savedGroups;
  if (services.some((service) => savedGroupsOf(service)?.length)) {
    partitions.push(groupServicesBySavedGroups({ services, savedGroupsOf }));
  }

  for (const { source, readValue } of ATTRIBUTE_STRATEGIES) {
    const valueOfService = (service: string) => {
      const values = attributes?.[service];
      return values ? readValue(values) : undefined;
    };
    if (services.some(valueOfService)) {
      partitions.push(groupServicesByAttribute({ source, services, valueOfService }));
    }
  }

  const namePrefix = groupServicesByNamePrefix({ services });
  const prefixGroupCount = namePrefix.groups.filter(({ kind }) => kind === 'attribute').length;
  if (prefixGroupCount >= NAME_PREFIX_MIN_GROUPS) {
    partitions.push(namePrefix);
  }

  const strategies: ServiceGroupingStrategy[] = partitions.map((partition) => ({
    ...partition,
    ...scoreGroupingStrategy({ partition, services, edges }),
  }));
  return { automatic: chooseAutomaticGroupingStrategy({ strategies }), strategies };
}

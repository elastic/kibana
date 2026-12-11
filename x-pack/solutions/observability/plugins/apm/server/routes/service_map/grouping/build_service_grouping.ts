/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type {
  AttributeGroupingSource,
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
import { NAME_PREFIX_MIN_GROUPS } from './constants';
import { groupServicesByAttribute } from './group_services_by_attribute';
import { groupServicesByCalls } from './group_services_by_calls';
import { groupServicesByNamePrefix } from './group_services_by_name_prefix';
import { groupServicesBySavedGroups } from './group_services_by_saved_groups';
import { matchCallGraphToServices } from './match_service_call_graph';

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
 * of their name when that finds at least `NAME_PREFIX_MIN_GROUPS` groups. Until
 * strategies are scored, grouping by calls is the one shown automatically and the only one that
 * passes. With no calls between the map's services, every service is in the not connected group,
 * which tells the user calls are missing rather than hiding the grouping.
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
  const calls = groupServicesByCalls({ services, edges, stats });
  const strategies: ServiceGroupingStrategy[] = [{ ...calls, passes: true }];

  const savedGroupsOf = (service: string) => attributes?.[service]?.savedGroups;
  if (services.some((service) => savedGroupsOf(service)?.length)) {
    strategies.push({
      ...groupServicesBySavedGroups({ services, savedGroupsOf }),
      passes: false,
    });
  }

  for (const { source, readValue } of ATTRIBUTE_STRATEGIES) {
    const valueOfService = (service: string) => {
      const values = attributes?.[service];
      return values ? readValue(values) : undefined;
    };
    if (services.some(valueOfService)) {
      strategies.push({
        ...groupServicesByAttribute({ source, services, valueOfService }),
        passes: false,
      });
    }
  }

  const namePrefix = groupServicesByNamePrefix({ services });
  const prefixGroupCount = namePrefix.groups.filter(({ kind }) => kind === 'attribute').length;
  if (prefixGroupCount >= NAME_PREFIX_MIN_GROUPS) {
    strategies.push({ ...namePrefix, passes: false });
  }

  return {
    // placeholders until strategies are scored against each other
    automatic: 'calls',
    strategies,
  };
}

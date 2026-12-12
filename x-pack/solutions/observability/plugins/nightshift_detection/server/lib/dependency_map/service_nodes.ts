/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DependencyEdge } from '../../../common/dependency_map';

/** The services that no edge touches, in name order. */
export const getEdgelessServices = ({
  services,
  edges,
}: {
  services: ReadonlySet<string>;
  edges: readonly Pick<DependencyEdge, 'source' | 'target'>[];
}): string[] => {
  const touched = new Set<string>();
  for (const { source, target } of edges) {
    touched.add(source);
    touched.add(target);
  }
  return [...services].filter((service) => !touched.has(service)).sort();
};

/** Whether a service node has this exact name; undefined when there is no service node at all. */
export const isInTopology = ({
  service,
  services,
}: {
  service: string;
  services: ReadonlySet<string>;
}): boolean | undefined => (services.size === 0 ? undefined : services.has(service));

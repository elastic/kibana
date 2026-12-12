/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { GRAPH_ENDPOINT_KIND } from '../../../../../services/unit_graph';

/**
 * The kinds of Map component that show an Activity status. Routing nodes and rules have no
 * Activity status, so they are not here, and this is not the list of every kind of component.
 */
export const COMPONENT_WITH_ACTIVITY_KIND = {
  source: GRAPH_ENDPOINT_KIND.source,
  destination: GRAPH_ENDPOINT_KIND.destination,
  processing: GRAPH_ENDPOINT_KIND.processing,
} as const;

export type ComponentWithActivityKind =
  (typeof COMPONENT_WITH_ACTIVITY_KIND)[keyof typeof COMPONENT_WITH_ACTIVITY_KIND];

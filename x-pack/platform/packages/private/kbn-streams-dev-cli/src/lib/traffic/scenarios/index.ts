/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { CLAIMS_SCENARIO } from './claims';
import { ECOMMERCE_SCENARIO } from './ecommerce';
import type { TrafficScenario } from './types';

export type {
  BusinessEvent,
  EntryOperation,
  InfraDependency,
  ServiceEdge,
  ServiceGraph,
  ServiceNode,
  ServiceRuntime,
  TrafficScenario,
} from './types';

export const TRAFFIC_SCENARIOS: readonly TrafficScenario[] = [ECOMMERCE_SCENARIO, CLAIMS_SCENARIO];

export const DEFAULT_SCENARIO_ID = ECOMMERCE_SCENARIO.id;

export const findTrafficScenario = (id: string): TrafficScenario | undefined =>
  TRAFFIC_SCENARIOS.find((scenario) => scenario.id === id);

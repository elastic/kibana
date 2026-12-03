/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { StreamsUnit } from '@kbn/streams-schema';

/**
 * Whether the unit can send telemetry, heartbeat included. Its collector exports metrics with the
 * API key of a local Elasticsearch destination. A remote one has its own key for another cluster,
 * so it does not count. The unit is not schema-validated on save, so every level is checked.
 */
export const canUnitReport = (unit: StreamsUnit.Configuration | undefined): boolean =>
  Array.isArray(unit?.destinations) &&
  unit.destinations.some((destination) => destination?.type === 'elasticsearch');

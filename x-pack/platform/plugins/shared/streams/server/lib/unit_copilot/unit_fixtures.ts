/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentCatalogue, StreamsUnit } from '@kbn/streams-schema';

// Units and a catalogue for the tests of the copilot, so each test file does not write its own.

type UnitConfiguration = StreamsUnit.Configuration;

export const emptyUnit: UnitConfiguration = { sources: [], destinations: [], pipelines: [] };

export const testCatalogue: ComponentCatalogue = {
  schema_version: 'v1',
  component_revision: 'test',
  components: [],
  metadata: { schema_version: 'v1', enum_sets: {}, path_sets: {} },
  definitions: [
    {
      kind: 'source',
      type: 'otlp',
      schema_version: 'v1',
      display_name: 'OTLP',
      supported_telemetry: ['logs', 'metrics', 'traces'],
      telemetry_selection: 'configurable',
      fields: [],
    },
  ],
};

/** The unit a test starts from: one OTLP source and nothing wired to it. */
export const savedUnit: UnitConfiguration = {
  sources: [{ id: 'otlp-in', name: 'OTLP', type: 'otlp', supported_telemetry: ['logs'] }],
  destinations: [],
  pipelines: [],
};

/** What a draft makes of {@link savedUnit}: its logs stored in a new index. */
export const draftUnit: UnitConfiguration = {
  sources: savedUnit.sources,
  destinations: [
    {
      id: 'es-checkout',
      name: 'Checkout logs',
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [
        { name: 'index', telemetry: ['logs'], value: 'logs-checkout.otel-default' },
        { name: 'api_key', value: { credential: 'es-checkout-api-key' } },
      ],
    },
  ],
  pipelines: [
    {
      id: 'checkout-logs',
      supported_telemetry: ['logs'],
      config: [
        { name: 'sources', value: ['otlp-in'] },
        { name: 'destinations', value: ['es-checkout'] },
      ],
    },
  ],
};

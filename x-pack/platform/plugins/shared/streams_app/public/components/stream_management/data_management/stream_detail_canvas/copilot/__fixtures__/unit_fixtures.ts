/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Unit } from '../../../../../../services/unit_repository';

// Units for the tests of the Map's chat, so each test file does not write its own.

type UnitConfiguration = Unit['unit'];

export const emptyUnit: UnitConfiguration = { sources: [], destinations: [], pipelines: [] };

export const otlpSource: UnitConfiguration['sources'][number] = {
  id: 'otlp-in',
  name: 'OTLP',
  type: 'otlp',
  supported_telemetry: ['logs'],
};

/** A Map with one OTLP source and nothing wired to it. */
export const otlpUnit: Unit = {
  unit: { sources: [otlpSource], destinations: [], pipelines: [] },
  ui_metadata: {},
};

/** What a draft makes of {@link otlpUnit}: its logs stored in a new index. */
export const storedLogsUnit: UnitConfiguration = {
  sources: [otlpSource],
  destinations: [
    {
      id: 'es-checkout',
      type: 'elasticsearch',
      supported_telemetry: ['logs'],
      config: [{ name: 'index', telemetry: ['logs'], value: 'logs-checkout.otel-default' }],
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

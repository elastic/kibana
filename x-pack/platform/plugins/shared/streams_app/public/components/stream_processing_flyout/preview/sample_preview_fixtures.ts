/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ProcessingNodeRef } from '../../../services/unit_graph';
import type { UnitSignal } from '../../../services/unit_pipeline';
import type { Unit } from '../../../services/unit_repository';

// A small staged unit for the stories and the tests of the preview pane: one pipeline with a
// processor, a route with a processor of its own, and a route that is not connected yet.

const createUnit = (telemetry: UnitSignal[]): Unit => ({
  unit: {
    sources: [{ id: 'otlp', type: 'otlp', supported_telemetry: telemetry }],
    destinations: [{ id: 'es', type: 'elasticsearch', supported_telemetry: telemetry }],
    processors: [
      // The first processor of the unit, where the `rejectedDraftInNode` fixture points.
      { id: 'parse', type: 'add_fields', supported_telemetry: telemetry },
      { id: 'redact', type: 'add_fields', supported_telemetry: telemetry },
    ],
    pipelines: [
      {
        id: 'main',
        supported_telemetry: telemetry,
        config: [
          { name: 'sources', value: ['otlp'] },
          { name: 'processors', value: ['parse'] },
          {
            name: 'routes',
            value: [
              { when: 'severity_number >= 17', destinations: ['es'], processors: ['redact'] },
              { when: 'attributes["team"] == "shop"', destinations: [] },
              { destinations: ['es'] },
            ],
          },
        ],
      },
    ],
  },
  ui_metadata: {},
});

/** A unit whose nodes carry every signal the pane has a state for. */
export const SAMPLE_PREVIEW_UNIT = createUnit(['logs', 'docs', 'traces', 'metrics']);

/** A unit whose nodes carry metrics only, which the pane does not show yet. */
export const SAMPLE_PREVIEW_METRICS_UNIT = createUnit(['metrics']);

export const SAMPLE_PREVIEW_PIPELINE_SLOT: ProcessingNodeRef = {
  kind: 'pipeline',
  pipelineId: 'main',
};

export const SAMPLE_PREVIEW_ROUTE_SLOT: ProcessingNodeRef = {
  kind: 'route',
  pipelineId: 'main',
  routeIndex: 0,
};

/** The route without a destination, which save leaves out of the unit. */
export const SAMPLE_PREVIEW_UNCONNECTED_SLOT: ProcessingNodeRef = {
  kind: 'route',
  pipelineId: 'main',
  routeIndex: 1,
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ComponentCatalogue } from '@kbn/streams-schema';
import { renderCatalogue } from './render_catalogue';

const catalogue: ComponentCatalogue = {
  schema_version: 'v1',
  component_revision: 'test',
  components: [],
  metadata: {
    schema_version: 'v1',
    enum_sets: {
      'path.locations': {
        options: [{ value: 'body' }, { value: 'attributes' }, { value: 'old', disabled: true }],
      },
    },
    path_sets: {
      'ottl.paths': {
        contexts: { log: [{ path: 'body' }, { path: 'severity_text' }, { path: 'body' }] },
        locations: { attributes: [{ path: 'service.name' }] },
      },
    },
  },
  definitions: [
    {
      kind: 'destination',
      type: 'elasticsearch',
      schema_version: 'v1',
      display_name: 'Elasticsearch',
      description: 'Writes records to Elasticsearch.',
      supported_telemetry: ['logs', 'metrics'],
      telemetry_selection: 'configurable',
      status: 'beta',
      fields: [
        {
          name: 'index',
          type: 'string',
          description: 'The index records are written to.',
          telemetry_selection: 'configurable',
        },
        { name: 'api_key', type: 'secret' },
      ],
    },
    {
      kind: 'processor',
      type: 'set',
      schema_version: 'v1',
      display_name: 'Set',
      supported_telemetry: ['logs'],
      telemetry_selection: 'configurable',
      fields: [
        {
          name: 'operations',
          type: 'array',
          required: true,
          min_items: 1,
          items: {
            type: 'object',
            fields: [
              { name: 'location', type: 'enum', enum_set: 'path.locations' },
              { name: 'path', type: 'path', path_set: 'ottl.paths', required: true },
              { name: 'value', type: 'literal', literal_kinds: ['string', 'boolean'] },
              { name: 'ottl_value', type: 'string', format: 'ottl_value' },
              {
                name: 'action',
                type: 'enum',
                required: true,
                options: [{ value: 'upsert' }, { value: 'insert' }],
              },
            ],
            choice_groups: [
              {
                id: 'value_source',
                fields: ['value', 'ottl_value'],
                min_selected: 1,
                max_selected: 1,
              },
            ],
          },
        },
      ],
    },
    {
      kind: 'source',
      type: 'otlp',
      schema_version: 'v1',
      display_name: 'OTLP',
      supported_telemetry: ['logs', 'metrics', 'traces'],
      telemetry_selection: 'configurable',
      max_selected_telemetry: 2,
      fields: [],
    },
    {
      kind: 'source',
      type: 'legacy',
      schema_version: 'v1',
      display_name: 'Legacy',
      supported_telemetry: ['logs'],
      telemetry_selection: 'fixed',
      status: 'deprecated',
      fields: [],
    },
  ],
};

describe('renderCatalogue', () => {
  it('lists the components by kind with their config entries, without deprecated ones', () => {
    expect(renderCatalogue(catalogue)).toMatchInlineSnapshot(`
      "## Sources

      type: otlp (OTLP)
        telemetry: logs, metrics, traces (at most 2 at once)
        config: none

      ## Processors

      type: set (Set)
        telemetry: logs
        config entries:
          - operations (list of object; required; at least 1)
            - location (one of body | attributes)
            - path (path, see paths \\"ottl.paths\\"; required)
            - value (literal string | boolean)
            - ottl_value (string, ottl_value)
            - action (one of upsert | insert; required)
            set exactly one of value, ottl_value

      ## Destinations

      type: elasticsearch (Elasticsearch, beta)
        Writes records to Elasticsearch.
        telemetry: logs, metrics
        config entries:
          - index (string; may be scoped with telemetry): The index records are written to.
          - api_key (secret, written as { credential: <name> })

      ## Paths

      paths \\"ottl.paths\\"
        by location (examples):
          attributes: service.name
        by OTTL context:
          log: body, severity_text"
    `);
  });
});

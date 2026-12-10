/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  diffRuntimeFields,
  flattenSchema,
  getMissingIndices,
  getRuntimeFields,
  selectRuntimeFields,
  toConsoleRequests,
} from './runtime_fields';

const meta = { description: 'test', optional: false };

const event = (eventType: string, schema: object) => ({ eventType, schema });

const scriptOf = (eventSchema: object, property: string): string =>
  getRuntimeFields([event('workflows_test', eventSchema)]).fields[property].script.source;

describe('flattenSchema', () => {
  it('keeps primitive types and turns nested objects into dotted paths', () => {
    expect(
      flattenSchema({
        name: { type: 'keyword', _meta: meta },
        count: { type: 'integer', _meta: meta },
        stats: {
          properties: { total: { type: 'long', _meta: meta } },
          _meta: meta,
        },
      })
    ).toEqual({ name: 'keyword', count: 'integer', 'stats.total': 'long' });
  });

  it('uses the item type of arrays of primitives and flattens arrays of objects', () => {
    expect(
      flattenSchema({
        tags: { type: 'array', items: { type: 'keyword', _meta: meta } },
        steps: {
          type: 'array',
          items: { properties: { id: { type: 'keyword', _meta: meta } } },
        },
        matrix: { type: 'array', items: { type: 'array', items: { type: 'long', _meta: meta } } },
        unknownItems: { type: 'array' },
      })
    ).toEqual({ tags: 'keyword', 'steps.id': 'keyword', matrix: 'array', unknownItems: 'array' });
  });
});

describe('getRuntimeFields', () => {
  it('emits keywords as strings', () => {
    const { fields } = getRuntimeFields([
      event('workflows_test', { name: { type: 'keyword', _meta: meta } }),
    ]);
    expect(fields.name).toEqual({
      type: 'keyword',
      script: {
        source: [
          "def props = params['_source']['properties'];",
          "if (props == null || props['name'] == null) { return; }",
          "def value = props['name'];",
          'for (def item : (value instanceof List ? value : [value])) {',
          '  if (item != null) { emit(item.toString()); }',
          '}',
        ].join('\n'),
      },
    });
  });

  it('maps text to keyword', () => {
    const { fields } = getRuntimeFields([
      event('workflows_test', { message: { type: 'text', _meta: meta } }),
    ]);
    expect(fields.message.type).toBe('keyword');
  });

  it('emits booleans as the keywords "true" and "false"', () => {
    const { fields } = getRuntimeFields([
      event('workflows_test', { success: { type: 'boolean', _meta: meta } }),
    ]);
    expect(fields.success.type).toBe('keyword');
    expect(fields.success.script.source).toContain('emit(String.valueOf(item));');
  });

  it.each(['integer', 'long', 'short', 'byte'])('maps %s to long', (schemaType) => {
    const eventSchema = { value: { type: schemaType, _meta: meta } };
    expect(getRuntimeFields([event('workflows_test', eventSchema)]).fields.value.type).toBe('long');
    expect(scriptOf(eventSchema, 'value')).toContain(
      'if (item instanceof Number) { emit(((Number) item).longValue()); }'
    );
  });

  it.each(['float', 'double'])('maps %s to double', (schemaType) => {
    const eventSchema = { value: { type: schemaType, _meta: meta } };
    expect(getRuntimeFields([event('workflows_test', eventSchema)]).fields.value.type).toBe(
      'double'
    );
    expect(scriptOf(eventSchema, 'value')).toContain(
      'if (item instanceof Number) { emit(((Number) item).doubleValue()); }'
    );
  });

  it('emits dates given as epoch milliseconds or ISO strings', () => {
    const eventSchema = { startedAt: { type: 'date', _meta: meta } };
    expect(getRuntimeFields([event('workflows_test', eventSchema)]).fields.startedAt.type).toBe(
      'date'
    );
    expect(scriptOf(eventSchema, 'startedAt')).toContain(
      'emit(java.time.Instant.parse(item.toString()).toEpochMilli());'
    );
  });

  it('ignores events that are not Workflows events', () => {
    const { fields } = getRuntimeFields([
      event('other_event', { otherProperty: { type: 'keyword', _meta: meta } }),
    ]);
    expect(fields).not.toHaveProperty('otherProperty');
  });

  it('skips nested properties and types a runtime field cannot hold', () => {
    const { fields, skipped } = getRuntimeFields([
      event('workflows_test', {
        stats: { properties: { total: { type: 'long', _meta: meta } }, _meta: meta },
        payload: { type: 'pass_through', _meta: meta },
      }),
    ]);
    expect(Object.keys(fields)).not.toContain('stats.total');
    expect(Object.keys(fields)).not.toContain('payload');
    expect(skipped).toEqual([
      'properties.payload (pass_through)',
      'properties.stats.total (nested)',
    ]);
  });

  it('keeps the first type of a property whose type differs between events', () => {
    const { fields, conflicts } = getRuntimeFields([
      event('workflows_first', { duration: { type: 'long', _meta: meta } }),
      event('workflows_second', { duration: { type: 'keyword', _meta: meta } }),
    ]);
    expect(fields.duration.type).toBe('long');
    expect(conflicts).toEqual(['duration: long vs keyword in workflows_second']);
  });

  it('adds workflowKey, joining the cluster to workflowId or each of workflowIds', () => {
    const { fields } = getRuntimeFields([
      event('workflows_test', { workflowId: { type: 'keyword', _meta: meta } }),
    ]);
    // Computed fields that no event has are added after the generated ones.
    expect(Object.keys(fields)).toEqual(['workflowId', 'workflowKey', 'templateOrigin']);
    expect(fields.workflowKey.type).toBe('keyword');
    expect(fields.workflowKey.script.source).toContain("doc['context.cluster_uuid'].value");
    expect(fields.workflowKey.script.source).toContain("['workflowId', 'workflowIds']");
    expect(fields.workflowKey.script.source).toContain("emit(cluster + ':' + id);");
  });

  it('replaces the generated templateOrigin, in place, with one that maps install to catalog', () => {
    const { fields } = getRuntimeFields([
      event('workflows_test', {
        templateSlug: { type: 'keyword', _meta: meta },
        templateOrigin: { type: 'keyword', _meta: meta },
        templateVersion: { type: 'keyword', _meta: meta },
      }),
    ]);
    expect(Object.keys(fields)).toEqual([
      'templateSlug',
      'templateOrigin',
      'templateVersion',
      'workflowKey',
    ]);
    expect(fields.templateOrigin.script.source).toContain(
      "emit(origin == 'install' ? 'catalog' : origin);"
    );
  });
});

describe('selectRuntimeFields', () => {
  const { fields } = getRuntimeFields([
    event('workflows_test', {
      templateSlug: { type: 'keyword', _meta: meta },
      success: { type: 'boolean', _meta: meta },
    }),
  ]);

  it('names every field runtime_<property>', () => {
    expect(Object.keys(selectRuntimeFields(fields))).toEqual([
      'runtime_templateSlug',
      'runtime_success',
      'runtime_workflowKey',
      'runtime_templateOrigin',
    ]);
  });

  it('keeps only the requested properties, with or without the prefix', () => {
    expect(Object.keys(selectRuntimeFields(fields, ['success', ' runtime_templateSlug']))).toEqual([
      'runtime_templateSlug',
      'runtime_success',
    ]);
  });

  it('throws for a property that no event has', () => {
    expect(() => selectRuntimeFields(fields, ['success', 'missingProperty'])).toThrow(
      'No Workflows event property named missingProperty'
    );
  });
});

describe('diffRuntimeFields', () => {
  const keywordField = { type: 'keyword', script: { source: 'emit("a");' } };

  it('adds only the fields that the data view does not have, and never changes existing ones', () => {
    const { toAdd, typeMismatches } = diffRuntimeFields(
      { runtime_a: keywordField, runtime_b: keywordField },
      { runtime_a: { type: 'keyword' } }
    );
    expect(toAdd).toEqual({ runtime_b: keywordField });
    expect(typeMismatches).toEqual([]);
  });

  it('reports existing fields with another type and leaves them out', () => {
    const { toAdd, typeMismatches } = diffRuntimeFields(
      { runtime_a: keywordField },
      { runtime_a: { type: 'boolean' } }
    );
    expect(toAdd).toEqual({});
    expect(typeMismatches).toEqual(['runtime_a: boolean on the data view, keyword here']);
  });
});

describe('getMissingIndices', () => {
  it('accepts an index pattern with wildcards that covers both indices', () => {
    expect(getMissingIndices('ebt-kibana-browser*,ebt-kibana-server*')).toEqual([]);
  });

  it('reports the indices that the pattern does not cover', () => {
    expect(getMissingIndices('ebt-kibana-browser')).toEqual(['ebt-kibana-server']);
  });
});

describe('toConsoleRequests', () => {
  it('prints one add-only request per field, without a space in the path', () => {
    const field = { type: 'keyword', script: { source: 'emit("a");' } };
    const requests = toConsoleRequests({ runtime_a: field }, 'my-data-view');
    expect(requests).toContain(
      `POST kbn:/api/data_views/data_view/my-data-view/runtime_field\n${JSON.stringify(
        { name: 'runtime_a', runtimeField: field },
        null,
        2
      )}`
    );
    expect(requests).not.toContain('/s/');
    expect(requests.match(/^POST /gm)).toHaveLength(1);
  });
});

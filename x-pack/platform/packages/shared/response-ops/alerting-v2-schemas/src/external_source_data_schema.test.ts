/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FIND_MAX_RESULT_WINDOW, MAX_PER_PAGE, MAX_SEARCH_LENGTH } from './constants';
import {
  createExternalSourceDataSchema,
  externalSourceIdSchema,
  externalSourceResponseSchema,
  findExternalSourcesRequestSchema,
  listExternalSourceTypesResponseSchema,
  putExternalSourceDataSchema,
  updateExternalSourceDataSchema,
} from './external_source_data_schema';

const validCreateData = {
  type: 'datadog',
  kind: 'alert',
  metadata: { name: 'Datadog production', routing_tags: ['team-a'] },
};

describe('createExternalSourceDataSchema', () => {
  it('accepts a valid external source', () => {
    expect(createExternalSourceDataSchema.safeParse(validCreateData).success).toBe(true);
  });

  it('accepts a signal external source without routing tags', () => {
    const result = createExternalSourceDataSchema.safeParse({
      ...validCreateData,
      kind: 'signal',
      metadata: { name: 'Signals' },
    });

    expect(result.success).toBe(true);
  });

  it('trims the name', () => {
    const result = createExternalSourceDataSchema.safeParse({
      ...validCreateData,
      metadata: { name: '  Datadog production  ' },
    });

    expect(result.success && result.data.metadata.name).toBe('Datadog production');
  });

  it.each([
    ['routing tags on a signal external source', { ...validCreateData, kind: 'signal' }],
    ['an unknown kind', { ...validCreateData, kind: 'rule' }],
    ['a connector id', { ...validCreateData, connector_id: 'connector-1' }],
    ['a missing type', { ...validCreateData, type: undefined }],
    ['an unknown type', { ...validCreateData, type: 'pagerduty' }],
    ['an empty name', { ...validCreateData, metadata: { name: '' } }],
    ['a whitespace-only name', { ...validCreateData, metadata: { name: '   ' } }],
    [
      'an empty tags array',
      { ...validCreateData, metadata: { name: 'External source', tags: [] } },
    ],
    ['an unknown field', { ...validCreateData, enabled: true }],
    ['an id with invalid characters', { ...validCreateData, id: 'not valid!' }],
    ['an id that starts with an underscore', { ...validCreateData, id: '_types' }],
  ])('rejects %s', (_, data) => {
    expect(createExternalSourceDataSchema.safeParse(data).success).toBe(false);
  });
});

describe('externalSourceIdSchema', () => {
  it.each(['external-source-1', 'datadog_prod', 'a_'])('accepts %s', (id) => {
    expect(externalSourceIdSchema.safeParse(id).success).toBe(true);
  });

  it.each(['_types', '_', '__x'])('rejects %s', (id) => {
    expect(externalSourceIdSchema.safeParse(id).success).toBe(false);
  });
});

describe('updateExternalSourceDataSchema', () => {
  it('accepts a partial metadata patch that clears a field', () => {
    const result = updateExternalSourceDataSchema.safeParse({
      metadata: { description: null, tags: ['datadog'] },
    });

    expect(result.success).toBe(true);
  });

  it('does not accept a whitespace-only name', () => {
    expect(updateExternalSourceDataSchema.safeParse({ metadata: { name: '   ' } }).success).toBe(
      false
    );
  });

  it('does not accept a connector id', () => {
    expect(updateExternalSourceDataSchema.safeParse({ connector_id: 'connector-2' }).success).toBe(
      false
    );
  });

  it('does not accept a kind', () => {
    expect(updateExternalSourceDataSchema.safeParse({ kind: 'signal' }).success).toBe(false);
  });

  it('does not accept a type', () => {
    expect(updateExternalSourceDataSchema.safeParse({ type: 'datadog' }).success).toBe(false);
  });
});

describe('externalSourceResponseSchema', () => {
  const validResponse = {
    ...validCreateData,
    id: 'external-source-1',
    connector_id: 'connector-1',
    version: 1,
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_by: null,
    updated_at: '2026-01-01T00:00:00.000Z',
  };

  it('accepts a supported type', () => {
    expect(externalSourceResponseSchema.safeParse(validResponse).success).toBe(true);
  });

  it('rejects an unsupported type', () => {
    expect(
      externalSourceResponseSchema.safeParse({ ...validResponse, type: 'pagerduty' }).success
    ).toBe(false);
  });
});

describe('findExternalSourcesRequestSchema', () => {
  it('accepts an empty query', () => {
    expect(findExternalSourcesRequestSchema.parse({})).toEqual({});
  });

  it('accepts every filter and coerces the paging query strings to numbers', () => {
    expect(
      findExternalSourcesRequestSchema.parse({
        page: '3',
        per_page: '10',
        search: 'production',
        sort_field: 'kind',
        sort_order: 'desc',
        connector_id: 'connector-1',
        type: 'datadog',
      })
    ).toEqual({
      page: 3,
      per_page: 10,
      search: 'production',
      sort_field: 'kind',
      sort_order: 'desc',
      connector_id: 'connector-1',
      type: 'datadog',
    });
  });

  it('rejects unknown fields', () => {
    expect(findExternalSourcesRequestSchema.safeParse({ unknown_field: 'x' }).success).toBe(false);
  });

  it('rejects an unsupported type and sort field', () => {
    expect(findExternalSourcesRequestSchema.safeParse({ type: 'pagerduty' }).success).toBe(false);
    expect(findExternalSourcesRequestSchema.safeParse({ sort_field: 'created_at' }).success).toBe(
      false
    );
  });

  it('bounds per_page and search', () => {
    expect(findExternalSourcesRequestSchema.safeParse({ per_page: MAX_PER_PAGE }).success).toBe(
      true
    );
    expect(findExternalSourcesRequestSchema.safeParse({ per_page: MAX_PER_PAGE + 1 }).success).toBe(
      false
    );
    expect(
      findExternalSourcesRequestSchema.safeParse({ search: 'a'.repeat(MAX_SEARCH_LENGTH + 1) })
        .success
    ).toBe(false);
  });

  it('rejects a page past the result window', () => {
    expect(
      findExternalSourcesRequestSchema.safeParse({
        page: FIND_MAX_RESULT_WINDOW / 100,
        per_page: 100,
      }).success
    ).toBe(true);
    expect(
      findExternalSourcesRequestSchema.safeParse({
        page: FIND_MAX_RESULT_WINDOW / 100 + 1,
        per_page: 100,
      }).success
    ).toBe(false);
  });
});

describe('putExternalSourceDataSchema', () => {
  it('accepts a full external source without an id', () => {
    expect(putExternalSourceDataSchema.safeParse(validCreateData).success).toBe(true);
  });

  it.each([
    ['an id in the body', { ...validCreateData, id: 'external-source-1' }],
    ['a connector id', { ...validCreateData, connector_id: 'connector-1' }],
    ['a missing type', { ...validCreateData, type: undefined }],
    ['routing tags on a signal external source', { ...validCreateData, kind: 'signal' }],
  ])('rejects %s', (_, data) => {
    expect(putExternalSourceDataSchema.safeParse(data).success).toBe(false);
  });
});

describe('listExternalSourceTypesResponseSchema', () => {
  const passingChecks = {
    connector_type_registered: true,
    enabled_in_config: true,
    enabled_in_license: true,
  };
  const availableType = {
    type: 'datadog',
    connector_type_id: '.datadog',
    available: true,
    minimum_license_required: 'enterprise',
    checks: passingChecks,
  };
  const toBody = (item: unknown) => ({ inbound_events_enabled: true, types: [item] });

  it.each([
    ['an available type', toBody(availableType)],
    [
      'a type unavailable by license',
      toBody({
        ...availableType,
        available: false,
        checks: { ...passingChecks, enabled_in_license: false },
      }),
    ],
    [
      'an unregistered type without a minimum license',
      toBody({
        type: 'datadog',
        connector_type_id: '.datadog',
        available: false,
        checks: {
          connector_type_registered: false,
          enabled_in_config: false,
          enabled_in_license: false,
        },
      }),
    ],
    [
      'inbound events disabled',
      { inbound_events_enabled: false, types: [{ ...availableType, available: false }] },
    ],
    ['no types', { inbound_events_enabled: true, types: [] }],
  ])('accepts %s', (_, body) => {
    expect(listExternalSourceTypesResponseSchema.safeParse(body).success).toBe(true);
  });

  it.each([
    ['a missing inbound events flag', { types: [availableType] }],
    ['an unknown type', toBody({ ...availableType, type: 'pagerduty' })],
    ['a missing connector type id', toBody({ ...availableType, connector_type_id: undefined })],
    ['missing checks', toBody({ ...availableType, checks: undefined })],
    [
      'a missing check',
      toBody({ ...availableType, checks: { ...passingChecks, enabled_in_license: undefined } }),
    ],
    ['an unknown license', toBody({ ...availableType, minimum_license_required: 'diamond' })],
    [
      'a license rank instead of a name',
      toBody({ ...availableType, minimum_license_required: '50' }),
    ],
    ['a numeric license rank', toBody({ ...availableType, minimum_license_required: 50 })],
  ])('rejects %s', (_, body) => {
    expect(listExternalSourceTypesResponseSchema.safeParse(body).success).toBe(false);
  });
});

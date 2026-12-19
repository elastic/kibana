/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { FIND_MAX_RESULT_WINDOW, MAX_PER_PAGE, MAX_SEARCH_LENGTH } from './constants';
import {
  createExternalSourceDataSchema,
  externalSourceResponseSchema,
  findExternalSourcesRequestSchema,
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

  it.each([true, false])('accepts enabled %s', (enabled) => {
    const result = createExternalSourceDataSchema.safeParse({ ...validCreateData, enabled });

    expect(result.success && result.data.enabled).toBe(enabled);
  });

  it('leaves enabled unset when it is omitted, so the client can default it', () => {
    const result = createExternalSourceDataSchema.safeParse(validCreateData);

    expect(result.success && result.data.enabled).toBeUndefined();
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
    ['an unknown field', { ...validCreateData, is_active: true }],
    ['a non-boolean enabled', { ...validCreateData, enabled: 'yes' }],
    ['an id with invalid characters', { ...validCreateData, id: 'not valid!' }],
  ])('rejects %s', (_, data) => {
    expect(createExternalSourceDataSchema.safeParse(data).success).toBe(false);
  });
});

describe('updateExternalSourceDataSchema', () => {
  it('accepts a partial metadata patch that clears a field', () => {
    const result = updateExternalSourceDataSchema.safeParse({
      metadata: { description: null, tags: ['datadog'] },
    });

    expect(result.success).toBe(true);
  });

  it.each([true, false])('accepts enabled %s', (enabled) => {
    expect(updateExternalSourceDataSchema.safeParse({ enabled }).success).toBe(true);
  });

  it('does not accept clearing enabled with null', () => {
    expect(updateExternalSourceDataSchema.safeParse({ enabled: null }).success).toBe(false);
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
    enabled: true,
    version: 1,
    created_by: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_by: null,
    updated_at: '2026-01-01T00:00:00.000Z',
  };

  it('accepts a supported type', () => {
    expect(externalSourceResponseSchema.safeParse(validResponse).success).toBe(true);
  });

  it('rejects a response without enabled', () => {
    const { enabled: _enabled, ...withoutEnabled } = validResponse;

    expect(externalSourceResponseSchema.safeParse(withoutEnabled).success).toBe(false);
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

  it.each([true, false])('accepts enabled %s', (enabled) => {
    const result = putExternalSourceDataSchema.safeParse({ ...validCreateData, enabled });

    expect(result.success && result.data.enabled).toBe(enabled);
  });

  it('leaves enabled unset when it is omitted, so a replace keeps the stored state', () => {
    const result = putExternalSourceDataSchema.safeParse(validCreateData);

    expect(result.success && result.data.enabled).toBeUndefined();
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

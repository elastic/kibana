/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  createExternalSourceDataSchema,
  externalSourceResponseSchema,
  updateExternalSourceDataSchema,
} from './external_source_data_schema';

const validCreateData = {
  type: 'datadog',
  kind: 'alert',
  metadata: { name: 'Datadog production', routing_tags: ['team-a'] },
  connector_id: 'connector-1',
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

  it.each([
    ['routing tags on a signal external source', { ...validCreateData, kind: 'signal' }],
    ['an unknown kind', { ...validCreateData, kind: 'rule' }],
    ['a missing type', { ...validCreateData, type: undefined }],
    ['an unknown type', { ...validCreateData, type: 'pagerduty' }],
    ['a missing connector id', { kind: 'alert', metadata: { name: 'External source' } }],
    ['an empty name', { ...validCreateData, metadata: { name: '' } }],
    [
      'an empty tags array',
      { ...validCreateData, metadata: { name: 'External source', tags: [] } },
    ],
    ['an unknown field', { ...validCreateData, enabled: true }],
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

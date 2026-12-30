/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ExternalSourceResponse } from '@kbn/alerting-v2-schemas';
import {
  isExternalSourceContentListItem,
  isExternalSourceListItem,
  toExternalSourceContentListItem,
  toExternalSourceListItem,
  type ExternalSourceListItem,
} from './external_source_list_item';

const externalSource = (
  overrides: Partial<ExternalSourceResponse> = {}
): ExternalSourceResponse => ({
  id: '1',
  type: 'datadog',
  kind: 'alert',
  metadata: { name: 'Source 1' },
  connector_id: 'connector-1',
  version: 1,
  created_by: null,
  created_at: '2026-01-01T00:00:00.000Z',
  updated_by: null,
  updated_at: '2026-01-01T00:00:00.000Z',
  ...overrides,
});

const listItem: ExternalSourceListItem = {
  id: '1',
  name: 'Source 1',
  type: 'datadog',
  kind: 'alert',
  tags: [],
  routingTags: [],
  connectorId: 'connector-1',
};

describe('toExternalSourceListItem', () => {
  it('maps an external source to a list item', () => {
    expect(toExternalSourceListItem(externalSource())).toEqual({
      ...listItem,
      description: undefined,
    });
  });

  it('maps the description, tags and routing tags', () => {
    expect(
      toExternalSourceListItem(
        externalSource({
          metadata: {
            name: 'Source 1',
            description: 'Owned by SRE',
            tags: ['prod'],
            routing_tags: ['sre'],
          },
        })
      )
    ).toMatchObject({ description: 'Owned by SRE', tags: ['prod'], routingTags: ['sre'] });
  });
});

describe('isExternalSourceListItem', () => {
  it('accepts a list item', () => {
    expect(isExternalSourceListItem(listItem)).toBe(true);
    expect(isExternalSourceListItem({ ...listItem, description: 'Owned by SRE' })).toBe(true);
  });

  it.each([
    ['undefined', undefined],
    ['null', null],
    ['an array', [listItem]],
    ['an unknown type', { ...listItem, type: 'unknown' }],
    ['an unknown kind', { ...listItem, kind: 'unknown' }],
    ['a missing name', { ...listItem, name: undefined }],
    ['a non-string description', { ...listItem, description: 1 }],
    ['non-string tags', { ...listItem, tags: [1] }],
    ['missing routing tags', { ...listItem, routingTags: undefined }],
    ['a missing connector id', { ...listItem, connectorId: undefined }],
  ])('rejects %s', (_label, value) => {
    expect(isExternalSourceListItem(value)).toBe(false);
  });
});

describe('toExternalSourceContentListItem', () => {
  it('uses the name as the title and keeps the list item on source', () => {
    expect(toExternalSourceContentListItem({ ...listItem, description: 'Owned by SRE' })).toEqual({
      id: '1',
      title: 'Source 1',
      description: 'Owned by SRE',
      source: { ...listItem, description: 'Owned by SRE' },
    });
  });
});

describe('isExternalSourceContentListItem', () => {
  it('accepts a row built from a list item', () => {
    expect(isExternalSourceContentListItem(toExternalSourceContentListItem(listItem))).toBe(true);
  });

  it('rejects a row without a list item on source', () => {
    expect(isExternalSourceContentListItem({ id: '1', title: 'Source 1' })).toBe(false);
  });
});

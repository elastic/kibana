/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { RelatedEntity } from '../types';
import { groupByResolutionTarget } from './use_users_with_email';

const user = (entityId: string, overrides: Partial<RelatedEntity> = {}): RelatedEntity => ({
  entityId,
  engineType: 'user',
  watchlistIds: [],
  resolvedTo: [],
  accountIds: [],
  ownsInferredIds: [],
  ...overrides,
});

describe('groupByResolutionTarget', () => {
  it('shows rows the store linked as one person, through their resolution target', () => {
    const okta = user('user:a@x@okta', { fullName: 'A' });
    const entra = user('user:a@x@entra_id', { resolvedTo: ['user:a@x@okta'] });
    expect(
      groupByResolutionTarget([okta, entra], [okta]).map(({ target, matchedIds }) => [
        target.entityId,
        matchedIds,
      ])
    ).toEqual([['user:a@x@okta', ['user:a@x@okta', 'user:a@x@entra_id']]]);
  });

  it('shows rows it did not link as separate people, and picks none', () => {
    const upper = user('user:A@x@okta');
    const lower = user('user:a@x@okta');
    expect(
      groupByResolutionTarget([upper, lower], []).map(({ target }) => target.entityId)
    ).toEqual(['user:A@x@okta', 'user:a@x@okta']);
  });

  it('keeps a matched row whose target could not be read', () => {
    const entra = user('user:a@x@entra_id', { resolvedTo: ['user:a@x@okta'] });
    expect(groupByResolutionTarget([entra], [])).toEqual([
      { target: entra, matchedIds: ['user:a@x@entra_id'] },
    ]);
  });

  it('is empty when nothing matched', () => {
    expect(groupByResolutionTarget([], [])).toEqual([]);
  });
});

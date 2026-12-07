/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildTagMetadata } from './tags';

describe('buildTagMetadata', () => {
  it('derives service tags from entities and adds the tags the model supported', () => {
    expect(
      buildTagMetadata({ serviceNames: ['Checkout', 'cart'], modelTags: ['Owner:Search', 'bad'] })
    ).toEqual({
      agent_tags: ['service:cart', 'service:checkout', 'team:search'],
      tags: ['service:cart', 'service:checkout', 'team:search'],
    });
  });

  it('keeps what a person added and never re-adds what they removed', () => {
    expect(
      buildTagMetadata({
        modelTags: ['team:serch', 'service:checkout'],
        metadata: { user_tags: ['team:search'], removed_tags: ['team:serch'] },
      })
    ).toEqual({
      agent_tags: ['service:checkout', 'team:serch'],
      tags: ['service:checkout', 'team:search'],
    });
  });

  it('writes nothing when no tag was found, so stored tags stay', () => {
    expect(buildTagMetadata({ modelTags: [], serviceNames: [] })).toBeUndefined();
    expect(buildTagMetadata({ modelTags: ['junk'] })).toBeUndefined();
  });
});

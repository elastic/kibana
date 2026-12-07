/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildTagMetadata } from './tags';

describe('buildTagMetadata', () => {
  it('derives service tags from entities and applies the model tags it is sure of', () => {
    expect(
      buildTagMetadata({ serviceNames: ['Checkout', 'cart'], modelTags: ['Owner:Search', 'bad'] })
    ).toEqual({
      agent_tags: ['service:cart', 'service:checkout', 'team:search'],
      suggested_tags: [],
      tag_evidence: [
        'service:checkout <- affected service',
        'service:cart <- affected service',
        'team:search <- agent answer',
      ],
      tags: ['service:cart', 'service:checkout', 'team:search'],
    });
  });

  it('keeps suggested tags out of the effective tags, with their evidence', () => {
    const result = buildTagMetadata({
      modelTags: [
        { tag: 'team:inference-team', status: 'applied', evidence: 'PagerDuty EIS; GitHub owner' },
        { tag: 'team:streams', status: 'suggested', evidence: 'GitHub catalog owner' },
      ],
    });

    expect(result?.tags).toEqual(['team:inference-team']);
    expect(result?.suggested_tags).toEqual(['team:streams']);
    expect(result?.tag_evidence).toEqual([
      'team:inference-team <- PagerDuty EIS; GitHub owner',
      'team:streams <- GitHub catalog owner',
    ]);
  });

  it('does not suggest what is applied, removed, or already settled by a person', () => {
    const result = buildTagMetadata({
      modelTags: [
        { tag: 'team:a', status: 'suggested' },
        { tag: 'team:b', status: 'suggested' },
        { tag: 'team:c', status: 'suggested' },
        { tag: 'team:c', status: 'applied' },
      ],
      metadata: { user_tags: ['team:a'], removed_tags: ['team:b'] },
    });

    expect(result?.suggested_tags).toEqual([]);
    expect(result?.tags).toEqual(['team:a', 'team:c']);
  });

  it('keeps what a person added and never re-adds what they removed', () => {
    expect(
      buildTagMetadata({
        modelTags: ['team:serch', 'service:checkout'],
        metadata: { user_tags: ['team:search'], removed_tags: ['team:serch'] },
      })?.tags
    ).toEqual(['service:checkout', 'team:search']);
  });

  it('writes nothing when no tag was found, so stored tags stay', () => {
    expect(buildTagMetadata({ modelTags: [], serviceNames: [] })).toBeUndefined();
    expect(buildTagMetadata({ modelTags: ['junk'] })).toBeUndefined();
  });
});

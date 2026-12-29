/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { mergeFeatureOverride } from './inference_override';

describe('mergeFeatureOverride', () => {
  const other = { feature_id: 'other', endpoints: [{ id: 'keep-me' }] };

  it('routes the feature to the endpoint and keeps every other feature', () => {
    expect(mergeFeatureOverride([other], 'alertzero_template_models', 'model-under-test')).toEqual([
      other,
      { feature_id: 'alertzero_template_models', endpoints: [{ id: 'model-under-test' }] },
    ]);
  });

  // The PUT replaces the document, so a second row for the feature would be ambiguous.
  it('replaces an existing row of the feature instead of adding a second one', () => {
    const features = mergeFeatureOverride(
      [other, { feature_id: 'alertzero_template_models', endpoints: [{ id: 'old' }] }],
      'alertzero_template_models',
      'model-under-test'
    );
    expect(features.filter(({ feature_id: id }) => id === 'alertzero_template_models')).toEqual([
      { feature_id: 'alertzero_template_models', endpoints: [{ id: 'model-under-test' }] },
    ]);
  });
});

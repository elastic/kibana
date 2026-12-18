/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  LABELED_PROFILE_NAME,
  isConvertedProfileName,
  isLabeledProfileName,
  isManagedProfile,
} from './profiles';

describe('isManagedProfile', () => {
  it('recognizes builtin profiles', () => {
    expect(isManagedProfile({ name: LABELED_PROFILE_NAME.defaultIndices, is_builtin: true })).toBe(
      true
    );
    expect(isManagedProfile({ name: 'catalog-fast', is_builtin: false })).toBe(false);
  });
});

describe('isLabeledProfileName', () => {
  it('recognizes the builtin profiles that have their own label', () => {
    expect(isLabeledProfileName(LABELED_PROFILE_NAME.defaultIndices)).toBe(true);
    expect(isLabeledProfileName(LABELED_PROFILE_NAME.dataStreams3d)).toBe(true);
  });

  it('also recognizes the previous names of the builtin profiles', () => {
    expect(isLabeledProfileName('default_indices')).toBe(true);
    expect(isLabeledProfileName('default_data_streams_7d')).toBe(true);
  });

  it('leaves out converted and custom profile names', () => {
    expect(isLabeledProfileName('_converted_indices')).toBe(false);
    expect(isLabeledProfileName('catalog-fast')).toBe(false);
  });
});

describe('isConvertedProfileName', () => {
  it('recognizes profiles converted from project settings', () => {
    expect(isConvertedProfileName('_converted_indices')).toBe(true);
    expect(isConvertedProfileName('_converted_data_streams')).toBe(true);
  });

  it('leaves out labeled and custom profile names', () => {
    expect(isConvertedProfileName('default_indices')).toBe(false);
    expect(isConvertedProfileName('catalog-fast')).toBe(false);
  });
});

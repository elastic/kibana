/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { supportsImageInput } from './supports_image_input';

describe('supportsImageInput', () => {
  it('returns true when metadata is undefined', () => {
    expect(supportsImageInput(undefined)).toBe(true);
  });

  it('returns true when heuristics are absent', () => {
    expect(supportsImageInput({ display: { name: 'Custom model' } })).toBe(true);
  });

  it('returns true when heuristics have no properties', () => {
    expect(supportsImageInput({ heuristics: { status: 'ga' } })).toBe(true);
  });

  it('returns true when properties include multimodal', () => {
    expect(supportsImageInput({ heuristics: { properties: ['multilingual', 'multimodal'] } })).toBe(
      true
    );
  });

  it('returns false when properties do not include multimodal', () => {
    expect(supportsImageInput({ heuristics: { properties: ['multilingual', 'reasoning'] } })).toBe(
      false
    );
  });

  it('returns false when properties are empty', () => {
    expect(supportsImageInput({ heuristics: { properties: [] } })).toBe(false);
  });
});

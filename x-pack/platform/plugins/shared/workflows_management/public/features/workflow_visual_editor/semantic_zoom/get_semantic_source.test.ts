/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSemanticSource } from './get_semantic_source';

const base = {
  availability: 'available' as const,
  startFailed: false,
  progress: undefined,
  hasSession: true,
  tags: { total: 100, modelTagged: 100, isTagging: false, failed: false },
  cards: { total: 10, summarized: 10, failed: false },
};

describe('getSemanticSource', () => {
  it('says rules when the browser has no model', () => {
    const source = getSemanticSource({ ...base, availability: 'unavailable', hasSession: false });
    expect(source.kind).toBe('rules');
    expect(source.label).toContain('no on-device model');
  });

  it('says rules while the model is not downloaded, and shows progress while it downloads', () => {
    const notYet = getSemanticSource({ ...base, availability: 'downloadable', hasSession: false });
    expect(notYet.kind).toBe('rules');
    expect(notYet.label).toContain('not downloaded');
    const downloading = getSemanticSource({
      ...base,
      availability: 'downloading',
      progress: 0.42,
      hasSession: false,
    });
    expect(downloading.label).toContain('42%');
  });

  it('says rules while an available model has not started', () => {
    const source = getSemanticSource({ ...base, hasSession: false });
    expect(source.kind).toBe('rules');
    expect(source.label).toContain('starting');
  });

  it('says mixed with a count while the model works through the steps', () => {
    const source = getSemanticSource({
      ...base,
      tags: { total: 100, modelTagged: 40, isTagging: true, failed: false },
    });
    expect(source.kind).toBe('mixed');
    expect(source.label).toContain('40/100');
    expect(source.detail).toContain('still working');
  });

  it('says model once every step is tagged by it, and counts the cards it described', () => {
    const source = getSemanticSource({
      ...base,
      cards: { total: 10, summarized: 4, failed: false },
    });
    expect(source.kind).toBe('model');
    expect(source.detail).toContain('4 of 10 cards');
  });

  it('says error when the model failed, whatever else is true', () => {
    expect(getSemanticSource({ ...base, tags: { ...base.tags, failed: true } }).kind).toBe('error');
    expect(getSemanticSource({ ...base, startFailed: true, hasSession: false }).kind).toBe('error');
  });

  it('does not claim the model for a workflow with no steps to tag yet', () => {
    expect(
      getSemanticSource({
        ...base,
        hasSession: false,
        tags: { total: 0, modelTagged: 0, isTagging: false, failed: false },
      }).kind
    ).toBe('rules');
  });
});

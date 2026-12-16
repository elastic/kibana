/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { shouldMountNotificationCenter } from './visibility';

const shown = {
  uiEnabled: true,
  rolloutSegment: 'search',
  chromeStyle: 'project' as const,
  activeSolutionId: 'es' as const,
  canShow: true,
};

describe('shouldMountNotificationCenter', () => {
  it('mounts on the Search project nav when the segment is search', () => {
    expect(shouldMountNotificationCenter(shown)).toBe(true);
  });

  it('accepts the navigation id es as the search segment', () => {
    expect(shouldMountNotificationCenter({ ...shown, rolloutSegment: 'es' })).toBe(true);
  });

  it('stays hidden on classic navigation', () => {
    expect(shouldMountNotificationCenter({ ...shown, chromeStyle: 'classic' })).toBe(false);
  });

  it('stays hidden when the UI flag is off', () => {
    expect(shouldMountNotificationCenter({ ...shown, uiEnabled: false })).toBe(false);
  });

  it('stays hidden without the show privilege', () => {
    expect(shouldMountNotificationCenter({ ...shown, canShow: false })).toBe(false);
  });

  it('stays hidden when the active solution does not match the segment', () => {
    expect(shouldMountNotificationCenter({ ...shown, activeSolutionId: 'security' })).toBe(false);
    expect(shouldMountNotificationCenter({ ...shown, rolloutSegment: 'security' })).toBe(false);
    expect(
      shouldMountNotificationCenter({
        ...shown,
        rolloutSegment: 'observability',
        activeSolutionId: 'oblt',
      })
    ).toBe(true);
  });

  it('stays hidden for an unknown segment or when no solution is active', () => {
    expect(shouldMountNotificationCenter({ ...shown, rolloutSegment: 'platform' })).toBe(false);
    expect(shouldMountNotificationCenter({ ...shown, activeSolutionId: null })).toBe(false);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { credentialsChanged, shouldRescanAfterEdit } from './should_rescan_after_edit';

describe('shouldRescanAfterEdit', () => {
  it.each(['failed', 'interrupted', 'stopped'] as const)(
    'rescans changed credentials after a %s scan',
    (state) => {
      expect(shouldRescanAfterEdit({ changedCredentials: true, latestScan: { state } })).toBe(true);
    }
  );

  it('rescans changed credentials when there is no scan yet', () => {
    expect(shouldRescanAfterEdit({ changedCredentials: true, latestScan: null })).toBe(true);
    expect(shouldRescanAfterEdit({ changedCredentials: true, latestScan: undefined })).toBe(true);
  });

  it('leaves a finished or running scan alone', () => {
    expect(shouldRescanAfterEdit({ changedCredentials: true, latestScan: { state: 'done' } })).toBe(
      false
    );
    expect(
      shouldRescanAfterEdit({ changedCredentials: true, latestScan: { state: 'running' } })
    ).toBe(false);
  });

  it('starts nothing when the credentials did not change', () => {
    expect(
      shouldRescanAfterEdit({ changedCredentials: false, latestScan: { state: 'failed' } })
    ).toBe(false);
    expect(shouldRescanAfterEdit({ changedCredentials: false, latestScan: null })).toBe(false);
  });
});

describe('credentialsChanged', () => {
  it('is true when the save sent a secret', () => {
    expect(
      credentialsChanged({ submittedSecrets: { authHeader: 'x' }, before: {}, after: {} })
    ).toBe(true);
  });

  it('is false for empty secrets and an unchanged config (a rename)', () => {
    expect(
      credentialsChanged({
        submittedSecrets: { authHeader: '' },
        before: { apiUrl: 'a' },
        after: { apiUrl: 'a' },
      })
    ).toBe(false);
    expect(credentialsChanged({ submittedSecrets: undefined, before: {}, after: {} })).toBe(false);
  });

  it('is true when a sign-in setting of the config changed, false for other config', () => {
    expect(
      credentialsChanged({
        submittedSecrets: {},
        before: { apiUrl: 'a' },
        after: { apiUrl: 'b' },
      })
    ).toBe(true);
    expect(
      credentialsChanged({
        submittedSecrets: {},
        before: { selectedActions: ['x'] },
        after: { selectedActions: ['y'] },
      })
    ).toBe(false);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { VendorApiManifest } from '../shared/common/manifest';
import { vendorSpecFactsOf } from './vendor_spec_facts';

const manifest: VendorApiManifest = {
  sources: {},
  operations: {
    listThings: [{ source: 'v1', method: 'get', path: '/things' }],
    noOperations: [],
  },
};

describe('vendorSpecFactsOf', () => {
  it('tracks an action that calls an operation a source lists', () => {
    expect(vendorSpecFactsOf('listThings', { manifest, exemption: undefined }).status).toBe(
      'tracked'
    );
  });

  it('leaves an action untracked when it calls nothing a source lists', () => {
    for (const action of ['noOperations', 'missing']) {
      expect(vendorSpecFactsOf(action, { manifest, exemption: undefined }).status).toBe(
        'untracked'
      );
    }
  });

  it('reports a connector with neither a manifest nor an exemption as not recorded', () => {
    expect(vendorSpecFactsOf('a', { manifest: undefined, exemption: undefined })).toEqual({
      status: 'not_recorded',
      exemptionApiType: null,
      exemptionReason: null,
      exemptionBlockedBy: null,
    });
  });

  it('carries a permanent exemption and the issue behind a temporary one', () => {
    expect(
      vendorSpecFactsOf('a', {
        manifest: undefined,
        exemption: { category: 'permanent', apiType: 'no_public_spec', reason: 'No spec.' },
      })
    ).toEqual({
      status: 'exempt',
      exemptionApiType: 'no_public_spec',
      exemptionReason: 'No spec.',
      exemptionBlockedBy: null,
    });
    expect(
      vendorSpecFactsOf('a', {
        manifest: undefined,
        exemption: {
          category: 'temporary',
          apiType: 'spec_mismatch',
          reason: 'Wrong spec.',
          blockedBy: 123,
        },
      })
    ).toMatchObject({ status: 'temporarily_exempt', exemptionBlockedBy: 123 });
  });
});

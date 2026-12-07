/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildTrailPath, getFirstAlertId } from './trail_link';
import { MAX_TRAIL_URL_ID_LENGTH } from './trail_url_state';

describe('getFirstAlertId', () => {
  it('returns the first alert id', () => {
    expect(getFirstAlertId({ alertIds: ['alert-1', 'alert-2'] })).toBe('alert-1');
  });

  it('returns undefined for a missing or non-array alertIds', () => {
    expect(getFirstAlertId({})).toBeUndefined();
    expect(getFirstAlertId({ alertIds: 'alert-1' })).toBeUndefined();
    expect(getFirstAlertId({ alertIds: { 0: 'alert-1' } })).toBeUndefined();
    expect(getFirstAlertId({ alertIds: [] })).toBeUndefined();
  });

  it('returns undefined for a non-string first element', () => {
    expect(getFirstAlertId({ alertIds: [42, 'alert-2'] })).toBeUndefined();
    expect(getFirstAlertId({ alertIds: [null] })).toBeUndefined();
    expect(getFirstAlertId({ alertIds: [{ id: 'alert-1' }] })).toBeUndefined();
  });

  it('returns undefined for an empty or over-long first id', () => {
    expect(getFirstAlertId({ alertIds: ['', 'alert-2'] })).toBeUndefined();
    expect(
      getFirstAlertId({ alertIds: ['x'.repeat(MAX_TRAIL_URL_ID_LENGTH + 1)] })
    ).toBeUndefined();
    const atLimit = 'x'.repeat(MAX_TRAIL_URL_ID_LENGTH);
    expect(getFirstAlertId({ alertIds: [atLimit] })).toBe(atLimit);
  });

  it('never throws on null, undefined or primitives', () => {
    expect(getFirstAlertId(null)).toBeUndefined();
    expect(getFirstAlertId(undefined)).toBeUndefined();
    expect(getFirstAlertId('alertIds')).toBeUndefined();
    expect(getFirstAlertId(7)).toBeUndefined();
    expect(getFirstAlertId([])).toBeUndefined();
  });
});

describe('buildTrailPath', () => {
  it('opens the trail of the alert on the Trails page', () => {
    expect(buildTrailPath('alert-1')).toBe('/trails?alert=alert-1');
  });

  it('url-encodes the id', () => {
    // Form encoding, as `buildTrailUrlSearch` writes it: a space is `+`.
    expect(buildTrailPath('a b&c=d/é')).toBe('/trails?alert=a+b%26c%3Dd%2F%C3%A9');
  });

  it('opens it for the proposal without pinning, in the order alert then proposal', () => {
    expect(buildTrailPath('alert-1', { proposalId: 'prop-1' })).toBe(
      '/trails?alert=alert-1&proposal=prop-1'
    );
  });

  it('keeps the one-argument form', () => {
    expect(buildTrailPath('alert-1', {})).toBe('/trails?alert=alert-1');
    expect(buildTrailPath('alert-1', { proposalId: undefined })).toBe('/trails?alert=alert-1');
  });

  it('drops a proposal id over the bound, like every id', () => {
    expect(buildTrailPath('alert-1', { proposalId: 'p'.repeat(MAX_TRAIL_URL_ID_LENGTH + 1) })).toBe(
      '/trails?alert=alert-1'
    );
  });
});

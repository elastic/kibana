/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeSessionView, encodeSessionView, sessionViewFilterKeys } from './session_view';

describe('session view', () => {
  it('keeps the experience filter through encode and decode', () => {
    const view = decodeSessionView(
      encodeSessionView({ experience: 'frustrated', browser: 'Chrome' })
    );

    expect(view).toEqual({ version: 1, experience: 'frustrated', browser: 'Chrome' });
  });

  it('lists experience among the filters a view holds', () => {
    expect(sessionViewFilterKeys()).toContain('experience');
  });

  it('drops a view with a rating that does not exist', () => {
    const encoded = encodeSessionView({ experience: 'terrible' as 'good' });

    expect(decodeSessionView(encoded)).toBeUndefined();
  });
});

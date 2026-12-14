/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getAttackDetailsUrl } from '.';

describe('getAttackDetailsUrl', () => {
  it('returns the space-aware path of the attack details redirect route', () => {
    expect(
      getAttackDetailsUrl({
        attackId: 'attack-1',
        index: '.adhoc.alerts-security.attack.discovery.alerts-default',
        spaceId: 'default',
        timestamp: '2025-12-15T18:39:20.762Z',
      })
    ).toEqual(
      '/s/default/app/security/attacks/redirect/attack-1?index=.adhoc.alerts-security.attack.discovery.alerts-default&timestamp=2025-12-15T18%3A39%3A20.762Z'
    );
  });

  it('targets the requested space', () => {
    expect(
      getAttackDetailsUrl({ attackId: 'attack-2', index: 'my-index', spaceId: 'my-space' })
    ).toEqual('/s/my-space/app/security/attacks/redirect/attack-2?index=my-index');
  });

  it('omits the timestamp when it is not provided', () => {
    expect(
      getAttackDetailsUrl({ attackId: 'attack-3', index: 'my-index', spaceId: 'default' })
    ).not.toContain('timestamp');
  });

  it('encodes the attack id and the index', () => {
    expect(
      getAttackDetailsUrl({
        attackId: 'a/b',
        index: 'index-1,index-2',
        spaceId: 'default',
      })
    ).toEqual('/s/default/app/security/attacks/redirect/a%2Fb?index=index-1%2Cindex-2');
  });
});

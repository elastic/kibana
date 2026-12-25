/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  ATTACK_DETAILS_REDIRECT_PATH,
  SECURITY_APP_PATH,
  buildAttackDetailPath,
  getAttackDetailsUrl,
} from '.';

describe('ATTACK_DETAILS_REDIRECT_PATH', () => {
  it('is the route served by the Security app', () => {
    expect(ATTACK_DETAILS_REDIRECT_PATH).toBe('/attacks/redirect');
  });
});

describe('buildAttackDetailPath', () => {
  it('builds path with timestamp', () => {
    expect(
      buildAttackDetailPath({
        attackId: 'test-id',
        index: 'test-index',
        timestamp: '2023-01-01T00:00:00.000Z',
      })
    ).toBe(
      `${ATTACK_DETAILS_REDIRECT_PATH}/test-id?index=test-index&timestamp=${encodeURIComponent(
        '2023-01-01T00:00:00.000Z'
      )}`
    );
  });

  it('builds path without timestamp', () => {
    expect(buildAttackDetailPath({ attackId: 'test-id', index: 'test-index' })).toBe(
      `${ATTACK_DETAILS_REDIRECT_PATH}/test-id?index=test-index`
    );
  });

  it('omits a null timestamp', () => {
    expect(
      buildAttackDetailPath({ attackId: 'test-id', index: 'test-index', timestamp: null })
    ).toBe(`${ATTACK_DETAILS_REDIRECT_PATH}/test-id?index=test-index`);
  });

  it('encodes parameters correctly', () => {
    expect(
      buildAttackDetailPath({
        attackId: 'test/id',
        index: 'test index,another',
        timestamp: '2023-01-01T00:00:00.000Z',
      })
    ).toBe(
      `${ATTACK_DETAILS_REDIRECT_PATH}/${encodeURIComponent('test/id')}?index=${encodeURIComponent(
        'test index,another'
      )}&timestamp=${encodeURIComponent('2023-01-01T00:00:00.000Z')}`
    );
  });
});

describe('SECURITY_APP_PATH', () => {
  it('is the path the Security app is served at', () => {
    expect(SECURITY_APP_PATH).toBe('/app/security');
  });
});

describe('getAttackDetailsUrl', () => {
  const index = '.adhoc.alerts-security.attack.discovery.alerts-default';
  const timestamp = '2025-12-15T18:39:20.762Z';
  const encodedQuery = `?index=${index}&timestamp=2025-12-15T18%3A39%3A20.762Z`;

  describe('without `publicBaseUrl`', () => {
    it('returns the path of the attack details redirect route, without the default space prefix', () => {
      expect(
        getAttackDetailsUrl({ attackId: 'attack-1', index, spaceId: 'default', timestamp })
      ).toEqual(`/app/security/attacks/redirect/attack-1${encodedQuery}`);
    });

    it('targets the requested space', () => {
      expect(
        getAttackDetailsUrl({ attackId: 'attack-2', index: 'my-index', spaceId: 'my-space' })
      ).toEqual('/s/my-space/app/security/attacks/redirect/attack-2?index=my-index');
    });

    it('encodes the attack id and the index', () => {
      expect(
        getAttackDetailsUrl({ attackId: 'a/b', index: 'index-1,index-2', spaceId: 'default' })
      ).toEqual('/app/security/attacks/redirect/a%2Fb?index=index-1%2Cindex-2');
    });
  });

  describe('with `serverBasePath` and without `publicBaseUrl`', () => {
    it('keeps the server base path in the relative path', () => {
      expect(
        getAttackDetailsUrl({
          attackId: 'attack-1',
          index,
          serverBasePath: '/kbn',
          spaceId: 'default',
          timestamp,
        })
      ).toEqual(`/kbn/app/security/attacks/redirect/attack-1${encodedQuery}`);
    });

    it('keeps the server base path in front of the space of a non-default space', () => {
      expect(
        getAttackDetailsUrl({
          attackId: 'attack-2',
          index,
          serverBasePath: '/kbn',
          spaceId: 'my-space',
          timestamp,
        })
      ).toEqual(`/kbn/s/my-space/app/security/attacks/redirect/attack-2${encodedQuery}`);
    });

    it('returns the same path as without a base path when the server base path is empty', () => {
      expect(
        getAttackDetailsUrl({
          attackId: 'attack-1',
          index,
          serverBasePath: '',
          spaceId: 'default',
          timestamp,
        })
      ).toEqual(`/app/security/attacks/redirect/attack-1${encodedQuery}`);
    });
  });

  it('prefers `publicBaseUrl` over `serverBasePath`, because `publicBaseUrl` already includes it', () => {
    expect(
      getAttackDetailsUrl({
        attackId: 'attack-1',
        index,
        publicBaseUrl: 'https://example.com/kibana',
        serverBasePath: '/kibana',
        spaceId: 'default',
        timestamp,
      })
    ).toEqual(`https://example.com/kibana/app/security/attacks/redirect/attack-1${encodedQuery}`);
  });

  describe('with `publicBaseUrl`', () => {
    it('returns an absolute URL, without the default space prefix', () => {
      expect(
        getAttackDetailsUrl({
          attackId: 'attack-1',
          index,
          publicBaseUrl: 'https://kibana.example.com',
          spaceId: 'default',
          timestamp,
        })
      ).toEqual(`https://kibana.example.com/app/security/attacks/redirect/attack-1${encodedQuery}`);
    });

    it('prefixes the space of a non-default space', () => {
      expect(
        getAttackDetailsUrl({
          attackId: 'attack-2',
          index,
          publicBaseUrl: 'https://kibana.example.com',
          spaceId: 'my-space',
          timestamp,
        })
      ).toEqual(
        `https://kibana.example.com/s/my-space/app/security/attacks/redirect/attack-2${encodedQuery}`
      );
    });

    it('keeps the server base path of the deployment', () => {
      expect(
        getAttackDetailsUrl({
          attackId: 'attack-3',
          index,
          publicBaseUrl: 'https://example.com/kibana',
          spaceId: 'default',
          timestamp,
        })
      ).toEqual(`https://example.com/kibana/app/security/attacks/redirect/attack-3${encodedQuery}`);
    });

    it('keeps the server base path of the deployment for a non-default space', () => {
      expect(
        getAttackDetailsUrl({
          attackId: 'attack-4',
          index,
          publicBaseUrl: 'https://example.com/kibana',
          spaceId: 'my-space',
          timestamp,
        })
      ).toEqual(
        `https://example.com/kibana/s/my-space/app/security/attacks/redirect/attack-4${encodedQuery}`
      );
    });

    it('does not double the slash when `publicBaseUrl` ends with one', () => {
      expect(
        getAttackDetailsUrl({
          attackId: 'attack-5',
          index: 'my-index',
          publicBaseUrl: 'https://example.com/kibana/',
          spaceId: 'default',
        })
      ).toEqual('https://example.com/kibana/app/security/attacks/redirect/attack-5?index=my-index');
    });
  });
});

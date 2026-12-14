/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildAttackDetailPath } from './attack_detail_path';
import { ATTACK_DETAILS_REDIRECT_PATH } from '../constants';

describe('buildAttackDetailPath', () => {
  it('keeps the redirect route that `getAttackDetailsUrl` in `@kbn/attack-discovery-schedules-common` stores in `kibana.alert.url`', () => {
    // That package cannot import this constant, so it holds its own copy of the route. If this
    // route changes, update `ATTACK_DETAILS_REDIRECT_PATH` in
    // `kbn-attack-discovery-schedules-common/impl/transforms/get_attack_details_url`, or the
    // URLs stored in attack documents stop resolving.
    expect(ATTACK_DETAILS_REDIRECT_PATH).toBe('/attacks/redirect');
  });

  it('builds path with timestamp', () => {
    const result = buildAttackDetailPath({
      attackId: 'test-id',
      index: 'test-index',
      timestamp: '2023-01-01T00:00:00.000Z',
    });
    expect(result).toBe(
      `${ATTACK_DETAILS_REDIRECT_PATH}/test-id?index=test-index&timestamp=${encodeURIComponent(
        '2023-01-01T00:00:00.000Z'
      )}`
    );
  });

  it('builds path without timestamp', () => {
    const result = buildAttackDetailPath({
      attackId: 'test-id',
      index: 'test-index',
    });
    expect(result).toBe(`${ATTACK_DETAILS_REDIRECT_PATH}/test-id?index=test-index`);
  });

  it('encodes parameters correctly', () => {
    const result = buildAttackDetailPath({
      attackId: 'test/id',
      index: 'test index,another',
      timestamp: '2023-01-01T00:00:00.000Z',
    });
    expect(result).toBe(
      `${ATTACK_DETAILS_REDIRECT_PATH}/${encodeURIComponent('test/id')}?index=${encodeURIComponent(
        'test index,another'
      )}&timestamp=${encodeURIComponent('2023-01-01T00:00:00.000Z')}`
    );
  });
});

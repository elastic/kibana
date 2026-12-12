/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { httpServerMock } from '@kbn/core/server/mocks';
import type { AlertingServerStart } from '@kbn/alerting-v2-plugin/server';
import { MAX_V2_RULE_IDS } from '../inventory/alerts';
import { createListAlertingV2Rules } from './list_alerting_v2_rules';

// The branded `SpaceId` type cannot be written as a literal.
const SPACE_ID = 'my-space' as never;

const setup = (findRules: jest.Mock) => {
  const getRulesClientWithRequestInSpace = jest.fn().mockResolvedValue({ findRules });
  const alertingVTwo = { getRulesClientWithRequestInSpace } as unknown as AlertingServerStart;
  const request = httpServerMock.createKibanaRequest();
  return {
    request,
    getRulesClientWithRequestInSpace,
    list: createListAlertingV2Rules(alertingVTwo, request, SPACE_ID),
  };
};

describe('createListAlertingV2Rules', () => {
  it('asks the rules client of the request and its space for the alert rules, one page of the limit', async () => {
    const findRules = jest.fn().mockResolvedValue({ items: [], total: 0 });
    const { list, request, getRulesClientWithRequestInSpace } = setup(findRules);

    await list();

    expect(getRulesClientWithRequestInSpace).toHaveBeenCalledWith(request, SPACE_ID);
    expect(findRules).toHaveBeenCalledWith({ perPage: MAX_V2_RULE_IDS, filter: 'kind: alert' });
  });

  it('returns the id and grouping fields of each rule, and the total', async () => {
    const findRules = jest.fn().mockResolvedValue({
      items: [{ id: 'grouped', grouping: { fields: ['host.name'] } }, { id: 'ungrouped' }],
      total: 2500,
    });
    const { list } = setup(findRules);

    expect(await list()).toEqual({
      rules: [
        { id: 'grouped', groupingFields: ['host.name'] },
        { id: 'ungrouped', groupingFields: [] },
      ],
      total: 2500,
    });
  });

  it('lets a failure of the rules client reach the caller', async () => {
    const findRules = jest.fn().mockRejectedValue(new Error('forbidden'));
    const { list } = setup(findRules);

    await expect(list()).rejects.toThrow('forbidden');
  });
});

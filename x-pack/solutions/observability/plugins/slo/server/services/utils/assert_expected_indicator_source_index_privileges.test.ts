/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock } from '@kbn/core/server/mocks';
import { IllegalArgumentError, SecurityException } from '../../errors';
import { createESQLCustomIndicator, createSLO } from '../fixtures/slo';
import { assertExpectedIndicatorSourceIndexPrivileges } from './assert_expected_indicator_source_index_privileges';

const privilegesResponse = (hasAllRequested: boolean) => ({
  application: {},
  cluster: {},
  has_all_requested: hasAllRequested,
  index: {},
  username: 'some-user',
});

describe('assertExpectedIndicatorSourceIndexPrivileges', () => {
  const slo = createSLO();

  it('resolves when the user has the required privileges', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.security.hasPrivileges.mockResolvedValue(privilegesResponse(true));

    await expect(assertExpectedIndicatorSourceIndexPrivileges(slo, esClient)).resolves.toBe(
      undefined
    );
  });

  it('throws a SecurityException when privileges are missing', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.security.hasPrivileges.mockResolvedValue(privilegesResponse(false));

    await expect(assertExpectedIndicatorSourceIndexPrivileges(slo, esClient)).rejects.toThrow(
      SecurityException
    );
  });

  it('forwards the signal to the privileges request', async () => {
    const esClient = elasticsearchServiceMock.createElasticsearchClient();
    esClient.security.hasPrivileges.mockResolvedValue(privilegesResponse(true));
    const { signal } = new AbortController();

    await assertExpectedIndicatorSourceIndexPrivileges(slo, esClient, { signal });

    expect(esClient.security.hasPrivileges).toHaveBeenCalledWith(expect.any(Object), { signal });
  });

  describe('ES|QL indicator', () => {
    it.each([
      ['FROM logs-a,logs-b* | WHERE x > 1', ['logs-a', 'logs-b*']],
      ['TS metrics-tsds', ['metrics-tsds']],
    ])('checks the source indices of [%s]', async (query, names) => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.security.hasPrivileges.mockResolvedValue(privilegesResponse(true));

      await assertExpectedIndicatorSourceIndexPrivileges(
        createSLO({ indicator: createESQLCustomIndicator({ query }) }),
        esClient
      );

      expect(esClient.security.hasPrivileges).toHaveBeenCalledWith(
        { index: [{ names, privileges: ['read', 'view_index_metadata'] }] },
        { signal: undefined }
      );
    });

    it('checks the sources of the generated query when a comment spans the query and an expression', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();
      esClient.security.hasPrivileges.mockResolvedValue(privilegesResponse(true));

      await assertExpectedIndicatorSourceIndexPrivileges(
        createSLO({
          indicator: createESQLCustomIndicator({
            query: 'FROM logs-a, /*',
            good: '*/ secret-* | STATS `slo.numerator` = COUNT(*)',
          }),
        }),
        esClient
      );

      expect(esClient.security.hasPrivileges).toHaveBeenCalledWith(
        { index: [{ names: ['logs-a', 'secret-*'], privileges: ['read', 'view_index_metadata'] }] },
        { signal: undefined }
      );
    });

    it('rejects a query without source indices', async () => {
      const esClient = elasticsearchServiceMock.createElasticsearchClient();

      await expect(
        assertExpectedIndicatorSourceIndexPrivileges(
          createSLO({ indicator: createESQLCustomIndicator({ query: 'ROW a = 1' }) }),
          esClient
        )
      ).rejects.toThrow(IllegalArgumentError);
      expect(esClient.security.hasPrivileges).not.toHaveBeenCalled();
    });
  });
});

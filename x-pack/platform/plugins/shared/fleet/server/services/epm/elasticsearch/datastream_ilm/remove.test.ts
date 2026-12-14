/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { elasticsearchServiceMock, loggingSystemMock } from '@kbn/core/server/mocks';
import { errors } from '@elastic/elasticsearch';

import { appContextService } from '../../../app_context';
import { retryTransientEsErrors } from '../retry';

import { deleteIlms } from './remove';

jest.mock('../../../app_context', () => ({
  appContextService: { getLogger: jest.fn() },
}));

// The retry itself is tested with the helper; here the call just has to go through it.
jest.mock('../retry', () => ({
  retryTransientEsErrors: jest.fn((esCall: () => Promise<unknown>) => esCall()),
}));

const managedBy = (packageName: string) => ({
  managed_by: 'fleet',
  managed: true,
  package: { name: packageName },
});

const policyResponse = (name: string, meta?: Record<string, unknown>) =>
  ({ [name]: { version: 1, policy: { phases: {}, ...(meta ? { _meta: meta } : {}) } } }) as any;

describe('deleteIlms', () => {
  let esClient: ReturnType<typeof elasticsearchServiceMock.createInternalClient>;
  const logger = loggingSystemMock.createLogger();

  const deletedPaths = () =>
    esClient.transport.request.mock.calls
      .map(([request]: any) => request)
      .filter((request: any) => request.method === 'DELETE')
      .map((request: any) => request.path);

  beforeEach(() => {
    jest.clearAllMocks();
    esClient = elasticsearchServiceMock.createInternalClient();
    (appContextService.getLogger as jest.Mock).mockReturnValue(logger);
  });

  it('deletes a policy that Fleet created for the package', async () => {
    esClient.ilm.getLifecycle.mockResolvedValue(
      policyResponse('my-policy', managedBy('my_package'))
    );

    await deleteIlms(esClient, ['my-policy'], 'my_package');

    expect(esClient.ilm.getLifecycle).toHaveBeenCalledWith({ name: 'my-policy' });
    expect(esClient.transport.request).toHaveBeenCalledWith(
      { method: 'DELETE', path: '_ilm/policy/my-policy' },
      { ignore: [404, 400] }
    );
  });

  it('does not delete a policy created for another package', async () => {
    esClient.ilm.getLifecycle.mockResolvedValue(
      policyResponse('logs', managedBy('some_other_package'))
    );

    await deleteIlms(esClient, ['logs'], 'my_package');

    expect(deletedPaths()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Not deleting ilm policy logs: it was not created by package my_package'
    );
  });

  it('does not delete a policy that Fleet did not create', async () => {
    esClient.ilm.getLifecycle.mockResolvedValue(policyResponse('logs'));

    await deleteIlms(esClient, ['logs'], 'my_package');

    expect(deletedPaths()).toEqual([]);
    expect(logger.warn).toHaveBeenCalled();
  });

  it('does not delete a policy that only claims to belong to the package', async () => {
    esClient.ilm.getLifecycle.mockResolvedValue(
      policyResponse('logs', { package: { name: 'my_package' } })
    );

    await deleteIlms(esClient, ['logs'], 'my_package');

    expect(deletedPaths()).toEqual([]);
  });

  it('skips a policy that no longer exists', async () => {
    esClient.ilm.getLifecycle.mockRejectedValue(
      new errors.ResponseError({ statusCode: 404, body: {} } as any)
    );

    await deleteIlms(esClient, ['gone'], 'my_package');

    expect(deletedPaths()).toEqual([]);
    expect(logger.warn).not.toHaveBeenCalled();
  });

  it('skips a policy that the lookup does not return', async () => {
    esClient.ilm.getLifecycle.mockResolvedValue({} as any);

    await deleteIlms(esClient, ['gone'], 'my_package');

    expect(deletedPaths()).toEqual([]);
  });

  it('decides policy by policy', async () => {
    esClient.ilm.getLifecycle.mockImplementation((async ({ name }: { name: string }) =>
      name === 'mine'
        ? policyResponse('mine', managedBy('my_package'))
        : policyResponse(name, managedBy('someone_else'))) as any);

    await deleteIlms(esClient, ['mine', 'theirs', 'also-theirs'], 'my_package');

    expect(deletedPaths()).toEqual(['_ilm/policy/mine']);
  });

  it('encodes the policy name in the request path', async () => {
    esClient.ilm.getLifecycle.mockResolvedValue(
      policyResponse('odd?name', managedBy('my_package'))
    );

    await deleteIlms(esClient, ['odd?name'], 'my_package');

    expect(deletedPaths()).toEqual(['_ilm/policy/odd%3Fname']);
  });

  it('looks the policy up through the transient error retry', async () => {
    esClient.ilm.getLifecycle.mockResolvedValue(
      policyResponse('my-policy', managedBy('my_package'))
    );

    await deleteIlms(esClient, ['my-policy'], 'my_package');

    expect(retryTransientEsErrors).toHaveBeenCalledTimes(1);
    expect(retryTransientEsErrors).toHaveBeenCalledWith(expect.any(Function), { logger });
  });

  it('skips the policy and warns, without failing, when the lookup still fails', async () => {
    esClient.ilm.getLifecycle.mockRejectedValue(new Error('lookup failed'));

    await expect(deleteIlms(esClient, ['my-policy'], 'my_package')).resolves.toBeUndefined();

    expect(deletedPaths()).toEqual([]);
    expect(logger.warn).toHaveBeenCalledWith(
      'Not deleting ilm policy my-policy: could not check which package created it: lookup failed'
    );
  });

  it('keeps going with the other policies when the lookup of one fails', async () => {
    esClient.ilm.getLifecycle.mockImplementation((async ({ name }: { name: string }) => {
      if (name === 'unreachable') throw new Error('lookup failed');
      return policyResponse(name, managedBy('my_package'));
    }) as any);

    await deleteIlms(esClient, ['unreachable', 'mine'], 'my_package');

    expect(deletedPaths()).toEqual(['_ilm/policy/mine']);
  });

  it('does nothing for an empty list', async () => {
    await deleteIlms(esClient, [], 'my_package');

    expect(esClient.ilm.getLifecycle).not.toHaveBeenCalled();
  });
});

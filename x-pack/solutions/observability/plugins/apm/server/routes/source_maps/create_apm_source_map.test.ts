/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { errors } from '@elastic/elasticsearch';
import Boom from '@hapi/boom';
import { elasticsearchClientMock } from '@kbn/core-elasticsearch-client-server-mocks';
import { loggingSystemMock } from '@kbn/core/server/mocks';
import { createApmSourceMap, getExistingApmSourceMap } from './create_apm_source_map';

const sourceMapIdParams = {
  serviceName: 'my-app',
  serviceVersion: '1.0.0-beta',
  bundleFilepath: 'bar',
};
const sourceMapContent = { version: 3, sources: ['foo.js'], mappings: 'AAAA' };

describe('getExistingApmSourceMap', () => {
  const getClient = (response: Record<string, unknown>) => {
    const client = elasticsearchClientMock.createInternalClient();
    client.get.mockResponse(response as never);
    return client;
  };

  it('reports no source map when the document does not exist', async () => {
    const internalESClient = getClient({ found: false });

    await expect(
      getExistingApmSourceMap({ internalESClient, ...sourceMapIdParams })
    ).resolves.toEqual({ exists: false });
    expect(internalESClient.get).toHaveBeenCalledWith(
      expect.objectContaining({ id: 'my-app-1.0.0-beta-bar' }),
      { ignore: [404] }
    );
  });

  it('returns the fleet id and version of the document of the same source map', async () => {
    const internalESClient = getClient({
      found: true,
      _seq_no: 7,
      _primary_term: 2,
      _source: {
        fleet_id: 'fleet-1',
        file: { path: 'bar' },
        service: { name: 'my-app', version: '1.0.0-beta' },
      },
    });

    await expect(
      getExistingApmSourceMap({ internalESClient, ...sourceMapIdParams })
    ).resolves.toEqual({ exists: true, fleetId: 'fleet-1', seqNo: 7, primaryTerm: 2 });
  });

  it('keeps the version but not the fleet id of a document of another source map with the same id', async () => {
    const internalESClient = getClient({
      found: true,
      _seq_no: 7,
      _primary_term: 2,
      _source: {
        fleet_id: 'fleet-1',
        file: { path: 'bar' },
        service: { name: 'my-app-1.0.0', version: 'beta' },
      },
    });

    await expect(
      getExistingApmSourceMap({ internalESClient, ...sourceMapIdParams })
    ).resolves.toEqual({ exists: true, fleetId: undefined, seqNo: 7, primaryTerm: 2 });
  });
});

describe('createApmSourceMap', () => {
  const logger = loggingSystemMock.createLogger();
  const create = (
    internalESClient: ReturnType<typeof elasticsearchClientMock.createInternalClient>
  ) =>
    createApmSourceMap({
      internalESClient,
      logger,
      fleetId: 'fleet-2',
      created: '2026-01-01T00:00:00.000Z',
      sourceMapContent,
      ...sourceMapIdParams,
    });

  it('writes the document without a version when the existing one is unknown', async () => {
    const internalESClient = elasticsearchClientMock.createInternalClient();

    await create(internalESClient);

    const [request] = internalESClient.index.mock.calls[0];
    expect(request).toMatchObject({ id: 'my-app-1.0.0-beta-bar' });
    expect(request).not.toHaveProperty('op_type');
    expect(request).not.toHaveProperty('if_seq_no');
  });

  it('creates the document only when there was none', async () => {
    const internalESClient = elasticsearchClientMock.createInternalClient();

    await createApmSourceMap({
      internalESClient,
      logger,
      fleetId: 'fleet-2',
      created: '2026-01-01T00:00:00.000Z',
      sourceMapContent,
      ...sourceMapIdParams,
      existing: { exists: false },
    });

    expect(internalESClient.index).toHaveBeenCalledWith(
      expect.objectContaining({ op_type: 'create' })
    );
  });

  it('replaces the document only at the version it was read at', async () => {
    const internalESClient = elasticsearchClientMock.createInternalClient();

    await createApmSourceMap({
      internalESClient,
      logger,
      fleetId: 'fleet-2',
      created: '2026-01-01T00:00:00.000Z',
      sourceMapContent,
      ...sourceMapIdParams,
      existing: { exists: true, fleetId: 'fleet-1', seqNo: 7, primaryTerm: 2 },
    });

    expect(internalESClient.index).toHaveBeenCalledWith(
      expect.objectContaining({ if_seq_no: 7, if_primary_term: 2 })
    );
  });

  it('turns a version conflict into a 409', async () => {
    const internalESClient = elasticsearchClientMock.createInternalClient();
    internalESClient.index.mockRejectedValue(
      new errors.ResponseError(
        elasticsearchClientMock.createApiResponse({
          statusCode: 409,
          body: { error: { type: 'version_conflict_engine_exception' } },
        })
      )
    );

    const error = await create(internalESClient).catch((caught: unknown) => caught);

    expect(Boom.isBoom(error)).toBe(true);
    expect((error as Boom.Boom).output.statusCode).toBe(409);
    expect((error as Boom.Boom).message).toContain('uploaded at the same time');
  });

  it('passes other errors on', async () => {
    const internalESClient = elasticsearchClientMock.createInternalClient();
    internalESClient.index.mockRejectedValue(new Error('boom'));

    await expect(create(internalESClient)).rejects.toThrow('boom');
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';
import { elasticsearchServiceMock } from '@kbn/core-elasticsearch-server-mocks';
import { configureFingerprintIngest } from './js_error_ingest';

const hook = 'logs@custom';
const child = 'digital-experience-browser-error-fingerprint';
const existing = {
  description: 'Customer processors',
  processors: [{ set: { field: 'foo', value: 'bar' } }],
  _meta: { owner: 'customer' },
  version: 7,
};

const setup = (pipelines: estypes.IngestGetPipelineResponse = {}) => {
  const client = elasticsearchServiceMock.createElasticsearchClient();
  client.security.hasPrivileges.mockResolvedValue({
    username: 'ana',
    has_all_requested: true,
    cluster: {},
    index: {},
    application: {},
  });
  client.ingest.getPipeline.mockResolvedValue(pipelines);
  return client;
};

describe('JS error fingerprint ingest', () => {
  it('installs the child before attaching it to a new versioned hook', async () => {
    const client = setup();
    await configureFingerprintIngest(client, 'setup');
    const [[pipeline], [custom]] = client.ingest.putPipeline.mock.calls;
    expect(pipeline).toMatchObject({
      id: child,
      version: 1,
      _meta: { managed_by: 'digital_experience' },
    });
    expect(custom).toMatchObject({
      id: hook,
      version: 1,
      processors: [
        { pipeline: { name: child, ignore_missing_pipeline: true, ignore_failure: true } },
      ],
    });
  });

  it('does not replace a shared hook created while the child was installing', async () => {
    const client = setup();
    client.ingest.getPipeline.mockResolvedValueOnce({}).mockResolvedValueOnce({ [hook]: existing });
    await expect(configureFingerprintIngest(client, true)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(client.ingest.putPipeline).toHaveBeenCalledTimes(1);
    expect(client.ingest.putPipeline).toHaveBeenCalledWith(expect.objectContaining({ id: child }));
  });

  it('preserves other processors and stays off across subsequent session setups', async () => {
    const client = setup({ [hook]: existing });
    await configureFingerprintIngest(client, 'setup');
    expect(client.ingest.putPipeline).not.toHaveBeenCalled();
    await configureFingerprintIngest(client, true);
    const [[pipeline], [custom]] = client.ingest.putPipeline.mock.calls;
    expect(custom).toMatchObject({
      id: hook,
      if_version: 7,
      description: existing.description,
      _meta: existing._meta,
      processors: [
        ...existing.processors,
        expect.objectContaining({ pipeline: expect.anything() }),
      ],
    });
    client.ingest.getPipeline.mockResolvedValue({
      [hook]: { ...existing, version: 8, processors: custom.processors },
      [child]: pipeline,
    });
    client.ingest.putPipeline.mockClear();
    await expect(configureFingerprintIngest(client, 'status')).resolves.toBe(true);
    await configureFingerprintIngest(client, true);
    expect(client.ingest.putPipeline).not.toHaveBeenCalled();
    await configureFingerprintIngest(client, false);
    expect(client.ingest.putPipeline).toHaveBeenCalledTimes(1);
    expect(client.ingest.putPipeline).toHaveBeenCalledWith(
      expect.objectContaining({
        id: hook,
        if_version: 8,
        processors: existing.processors,
        _meta: existing._meta,
      })
    );
    client.ingest.getPipeline.mockResolvedValue({
      [hook]: { version: 9, processors: [] },
      [child]: pipeline,
    });
    await configureFingerprintIngest(client, 'setup');
    await expect(configureFingerprintIngest(client, 'status')).resolves.toBe(false);
    expect(client.ingest.putPipeline).toHaveBeenCalledTimes(1);
  });

  it.each<estypes.IngestGetPipelineResponse>([
    { [child]: existing },
    { [hook]: { processors: existing.processors } },
    { [hook]: { ...existing, _meta: { managed: true } } },
  ])('does not take over conflicting or unversioned pipelines', async (pipelines) => {
    const client = setup(pipelines);
    await configureFingerprintIngest(client, 'setup');
    await expect(configureFingerprintIngest(client, 'status')).resolves.toBeUndefined();
    await expect(configureFingerprintIngest(client, true)).rejects.toMatchObject({
      output: { statusCode: 409 },
    });
    expect(client.ingest.putPipeline).not.toHaveBeenCalled();
  });
});

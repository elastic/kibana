/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ToolingLog } from '@kbn/tooling-log';
import { logElasticsearchBuildForOverride } from './log_elasticsearch_build';

const requestedImage =
  'docker.elastic.co/elasticsearch-ci/elasticsearch-serverless:git-0123456789ab';
const deployedHash = 'ec3ca2d0d9d78775374534aa25a09c6577bf73d5';

describe('logElasticsearchBuildForOverride', () => {
  const originalEnv = process.env;
  const log = { info: jest.fn(), warning: jest.fn() } satisfies Pick<
    ToolingLog,
    'info' | 'warning'
  >;
  let fetchSpy: jest.SpiedFunction<typeof fetch>;
  const readBuild = () =>
    logElasticsearchBuildForOverride('https://es.test', 'encoded-auth', 'test-project', log);

  beforeEach(() => {
    process.env = { ELASTICSEARCH_DOCKER_IMAGE: requestedImage };
    fetchSpy = jest.spyOn(global, 'fetch');
  });

  afterEach(() => {
    process.env = originalEnv;
    jest.restoreAllMocks();
    jest.clearAllMocks();
  });

  it('logs the hash reported by the running project separately from the requested image', async () => {
    process.env.KIBANA_MKI_QUALITY_GATE = '1';
    process.env.KIBANA_MKI_QUALITY_GATE_MONITORING = '1';
    fetchSpy.mockResolvedValue(new Response(JSON.stringify({ build: { hash: deployedHash } })));

    await readBuild();

    expect(fetchSpy).toHaveBeenCalledWith(
      'https://es.test/_xpack',
      expect.objectContaining({ headers: { Authorization: 'Basic encoded-auth' } })
    );
    expect(log.info).toHaveBeenCalledWith(
      `test-project: Running Elasticsearch build: ${deployedHash} (requested image: ${requestedImage}).`
    );
    expect(log.warning).not.toHaveBeenCalled();
  });

  it('does not request build info on a blocking quality gate', async () => {
    process.env.KIBANA_MKI_QUALITY_GATE = '1';
    await readBuild();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it('does not request build info without an override', async () => {
    delete process.env.ELASTICSEARCH_DOCKER_IMAGE;
    await readBuild();
    expect(fetchSpy).not.toHaveBeenCalled();
  });

  it.each([
    ['the build hash is absent', () => new Response('{}')],
    ['the endpoint is unavailable', () => new Response(null, { status: 404 })],
    ['the response is not JSON', () => new Response('Not JSON')],
  ])('warns without blocking the suite when %s', async (_label, response) => {
    fetchSpy.mockResolvedValue(response());
    await readBuild();
    expect(log.warning).toHaveBeenCalledWith(
      'test-project: Could not read the running Elasticsearch build hash.'
    );
    expect(log.info).not.toHaveBeenCalled();
  });

  it('also warns when the request times out', async () => {
    fetchSpy.mockRejectedValue(new DOMException('The operation timed out', 'TimeoutError'));
    await readBuild();
    expect(log.warning).toHaveBeenCalledTimes(1);
  });
});

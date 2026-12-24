/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import { FlagsReader } from '@kbn/dev-cli-runner';
import { REPO_ROOT } from '@kbn/repo-info';
import { getManagedOtlpUrl, resolveSettings } from './settings';

describe('resolveSettings', () => {
  it('defaults the backend repositories to siblings of the Kibana checkout', () => {
    const { repos, kubeContext, ingestPort, stateDir } = resolveSettings(new FlagsReader({}), {});

    expect(repos).toEqual({
      controller: Path.resolve(REPO_ROOT, '../streams-controller'),
      distributor: Path.resolve(REPO_ROOT, '../streams-config-distributor'),
      collector: Path.resolve(REPO_ROOT, '../hosted-otel-collector'),
    });
    expect(kubeContext).toBe('kind-streams');
    expect(ingestPort).toBe(14318);
    expect(stateDir).toBe(Path.resolve(REPO_ROOT, 'data/streams_dev'));
  });

  it('prefers a flag over the environment, and the environment over the default', () => {
    const env = { STREAMS_CONTROLLER_REPO: '/env/controller', KIBANA_URL: 'http://env:5601/' };
    const flags = new FlagsReader({ 'controller-repo': '/flag/controller' });

    const { repos, kibana, elasticsearch } = resolveSettings(flags, env);

    expect(repos.controller).toBe('/flag/controller');
    expect(kibana.url).toBe('http://env:5601');
    expect(elasticsearch.url).toBe('https://localhost:9200');
  });

  it('uses one user for Elasticsearch and Kibana', () => {
    const { kibana, elasticsearch } = resolveSettings(
      new FlagsReader({ username: 'someone', password: 'secret' }),
      {}
    );

    expect(kibana).toMatchObject({ username: 'someone', password: 'secret' });
    expect(elasticsearch).toMatchObject({ username: 'someone', password: 'secret' });
  });

  it('rejects an ingest port that is not a port', () => {
    expect(() => resolveSettings(new FlagsReader({ 'ingest-port': '99999' }), {})).toThrow(
      '"99999" is not a valid port'
    );
  });
});

describe('getManagedOtlpUrl', () => {
  it('is the local end of the ingest port-forward', () => {
    expect(getManagedOtlpUrl({ ingestPort: 4444 })).toBe('http://localhost:4444');
  });
});

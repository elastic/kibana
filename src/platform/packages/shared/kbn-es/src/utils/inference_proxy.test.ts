/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ToolingLog } from '@kbn/tooling-log';
import { setupInferenceProxy } from './inference_proxy';

const EIS_URL = 'https://inference.eu-west-1.aws.svc.qa.elastic.cloud';

describe('setupInferenceProxy', () => {
  const log = new ToolingLog();
  const originalEnv = process.env;

  beforeEach(() => {
    process.env = {
      ...originalEnv,
      HTTPS_PROXY: 'http://user:token@proxy.internal:3128',
      SSL_CERT_FILE: '/etc/ssl/certs/ca-certificates.crt',
    };
  });

  afterEach(() => {
    process.env = originalEnv;
  });

  it('points the node at a local forwarder and trusts the CA bundle', async () => {
    const esArgs = new Map([['xpack.inference.elastic.url', EIS_URL]]);

    const forwarder = await setupInferenceProxy(esArgs, log);
    try {
      expect(forwarder).toBeDefined();
      expect(esArgs.get('xpack.inference.http.proxy.host')).toBe('127.0.0.1');
      expect(esArgs.get('xpack.inference.http.proxy.port')).toBe(String(forwarder!.port));
      expect(esArgs.get('xpack.inference.elastic.http.ssl.certificate_authorities')).toBe(
        '/etc/ssl/certs/ca-certificates.crt'
      );
    } finally {
      await forwarder?.close();
    }
  });

  it.each([
    ['there is no proxy', { HTTPS_PROXY: '' }, EIS_URL],
    ['the proxy url has no credentials', { HTTPS_PROXY: 'http://proxy.internal:3128' }, EIS_URL],
    ['the proxy is an https one', { HTTPS_PROXY: 'https://user:token@proxy.internal' }, EIS_URL],
    ['the EIS url is not https', {}, 'http://host.docker.internal:3002'],
  ])('leaves the settings alone when %s', async (_, env, eisUrl) => {
    Object.assign(process.env, env);
    const esArgs = new Map([['xpack.inference.elastic.url', eisUrl]]);

    expect(await setupInferenceProxy(esArgs, log)).toBeUndefined();
    expect([...esArgs.keys()]).toEqual(['xpack.inference.elastic.url']);
  });
});

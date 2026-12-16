/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs';
import os from 'os';
import path from 'path';
import { ToolingLog } from '@kbn/tooling-log';
import { getInferenceProxyEsArgs, setupInferenceProxy } from './inference_proxy';

const EIS_ARGS = new Map([
  ['xpack.inference.elastic.url', 'https://inference.eu-west-1.aws.svc.qa.elastic.cloud'],
]);

describe('getInferenceProxyEsArgs', () => {
  describe('with a CA bundle', () => {
    let tmpDir: string;
    let caBundle: string;

    beforeAll(() => {
      tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'inference-proxy-'));
      caBundle = path.join(tmpDir, 'ca-certificates.crt');
      fs.writeFileSync(caBundle, '');
    });

    afterAll(() => {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    });

    it('trusts the SSL_CERT_FILE bundle for the EIS client, next to the proxy settings', () => {
      expect(
        getInferenceProxyEsArgs(EIS_ARGS, {
          HTTPS_PROXY: 'http://proxy.prod.citadel.internal:3128',
          SSL_CERT_FILE: caBundle,
        })
      ).toEqual([
        ['xpack.inference.http.proxy.host', 'proxy.prod.citadel.internal'],
        ['xpack.inference.http.proxy.port', '3128'],
        ['xpack.inference.elastic.http.ssl.certificate_authorities', caBundle],
      ]);
    });

    it('does not replace a certificate_authorities setting that is already present', () => {
      const esArgs = new Map([
        ...EIS_ARGS,
        ['xpack.inference.elastic.http.ssl.certificate_authorities', 'custom.pem'],
      ]);
      expect(
        getInferenceProxyEsArgs(esArgs, {
          HTTPS_PROXY: 'http://proxy.internal:3128',
          SSL_CERT_FILE: caBundle,
        })
      ).toEqual([
        ['xpack.inference.http.proxy.host', 'proxy.internal'],
        ['xpack.inference.http.proxy.port', '3128'],
      ]);
    });

    it('ignores a bundle that does not exist, which would stop Elasticsearch from starting', () => {
      expect(
        getInferenceProxyEsArgs(EIS_ARGS, {
          HTTPS_PROXY: 'http://proxy.internal:3128',
          SSL_CERT_FILE: path.join(tmpDir, 'missing.crt'),
        })
      ).toEqual([
        ['xpack.inference.http.proxy.host', 'proxy.internal'],
        ['xpack.inference.http.proxy.port', '3128'],
      ]);
    });

    it('does not set the bundle when no proxy applies', () => {
      expect(getInferenceProxyEsArgs(EIS_ARGS, { SSL_CERT_FILE: caBundle })).toEqual([]);
    });
  });

  it('returns the host and port of the HTTPS_PROXY url', () => {
    expect(
      getInferenceProxyEsArgs(EIS_ARGS, { HTTPS_PROXY: 'http://proxy.prod.citadel.internal:3128' })
    ).toEqual([
      ['xpack.inference.http.proxy.host', 'proxy.prod.citadel.internal'],
      ['xpack.inference.http.proxy.port', '3128'],
    ]);
  });

  it('falls back to the lowercase variable', () => {
    expect(getInferenceProxyEsArgs(EIS_ARGS, { https_proxy: 'http://10.100.0.2:3128' })).toEqual([
      ['xpack.inference.http.proxy.host', '10.100.0.2'],
      ['xpack.inference.http.proxy.port', '3128'],
    ]);
  });

  it('omits the port when the url uses the default one, which Elasticsearch defaults to as well', () => {
    expect(getInferenceProxyEsArgs(EIS_ARGS, { HTTPS_PROXY: 'http://proxy.internal' })).toEqual([
      ['xpack.inference.http.proxy.host', 'proxy.internal'],
    ]);
  });

  it('returns nothing without a proxy in the environment', () => {
    expect(getInferenceProxyEsArgs(EIS_ARGS, {})).toEqual([]);
    expect(getInferenceProxyEsArgs(EIS_ARGS, { HTTPS_PROXY: '' })).toEqual([]);
  });

  it('returns nothing when the node is not configured with an https EIS url', () => {
    const env = { HTTPS_PROXY: 'http://proxy.internal:3128' };
    expect(getInferenceProxyEsArgs(new Map(), env)).toEqual([]);
    expect(
      getInferenceProxyEsArgs(
        new Map([['xpack.inference.elastic.url', 'http://host.docker.internal:3002']]),
        env
      )
    ).toEqual([]);
  });

  it('ignores proxy urls Elasticsearch cannot use', () => {
    expect(
      getInferenceProxyEsArgs(EIS_ARGS, { HTTPS_PROXY: 'https://proxy.internal:3128' })
    ).toEqual([]);
    expect(getInferenceProxyEsArgs(EIS_ARGS, { HTTPS_PROXY: 'not a url' })).toEqual([]);
  });

  it('leaves the proxy to the caller when the proxy host or port is set explicitly', () => {
    const env = { HTTPS_PROXY: 'http://proxy.internal:3128' };
    expect(
      getInferenceProxyEsArgs(
        new Map([...EIS_ARGS, ['xpack.inference.http.proxy.host', 'other']]),
        env
      )
    ).toEqual([]);
    expect(
      getInferenceProxyEsArgs(
        new Map([...EIS_ARGS, ['xpack.inference.http.proxy.port', '8080']]),
        env
      )
    ).toEqual([]);
  });
});

describe('getInferenceProxyEsArgs via another address', () => {
  it('uses the given address instead of the one in HTTPS_PROXY', () => {
    expect(
      getInferenceProxyEsArgs(
        EIS_ARGS,
        { HTTPS_PROXY: 'http://user:token@proxy.prod.citadel.internal:3128' },
        { host: '127.0.0.1', port: 40123 }
      )
    ).toEqual([
      ['xpack.inference.http.proxy.host', '127.0.0.1'],
      ['xpack.inference.http.proxy.port', '40123'],
    ]);
  });
});

describe('setupInferenceProxy', () => {
  const log = new ToolingLog();
  const env = { HTTPS_PROXY: 'http://user:token@proxy.prod.citadel.internal:3128' };

  it('points the node at a local forwarder when the proxy url has credentials', async () => {
    const { settings, forwarder } = await setupInferenceProxy(EIS_ARGS, { log, env });
    try {
      expect(forwarder).toBeDefined();
      expect(forwarder!.host).toBe('127.0.0.1');
      expect(settings).toEqual([
        ['xpack.inference.http.proxy.host', '127.0.0.1'],
        ['xpack.inference.http.proxy.port', String(forwarder!.port)],
      ]);
    } finally {
      await forwarder?.close();
    }
  });

  it('points the node at the proxy directly when its url has no credentials', async () => {
    const result = await setupInferenceProxy(EIS_ARGS, {
      log,
      env: { HTTPS_PROXY: 'http://proxy.prod.citadel.internal:3128' },
    });
    expect(result.forwarder).toBeUndefined();
    expect(result.settings).toEqual([
      ['xpack.inference.http.proxy.host', 'proxy.prod.citadel.internal'],
      ['xpack.inference.http.proxy.port', '3128'],
    ]);
  });

  it('does nothing when no proxy applies', async () => {
    expect(await setupInferenceProxy(EIS_ARGS, { log, env: {} })).toEqual({ settings: [] });
    expect(await setupInferenceProxy(new Map(), { log, env })).toEqual({ settings: [] });
  });

  it('does not start a forwarder when the proxy host is set explicitly', async () => {
    const esArgs = new Map([...EIS_ARGS, ['xpack.inference.http.proxy.host', 'other-proxy']]);
    const result = await setupInferenceProxy(esArgs, { log, env });
    expect(result.forwarder).toBeUndefined();
    expect(result.settings).toEqual([]);
  });
});

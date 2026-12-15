/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getInferenceProxyEsArgs } from './inference_proxy';

const EIS_ARGS = new Map([
  ['xpack.inference.elastic.url', 'https://inference.eu-west-1.aws.svc.qa.elastic.cloud'],
]);

describe('getInferenceProxyEsArgs', () => {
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

  it('does not replace settings that are already present', () => {
    const env = { HTTPS_PROXY: 'http://proxy.internal:3128' };
    expect(
      getInferenceProxyEsArgs(
        new Map([...EIS_ARGS, ['xpack.inference.http.proxy.host', 'other']]),
        env
      )
    ).toEqual([['xpack.inference.http.proxy.port', '3128']]);
    expect(
      getInferenceProxyEsArgs(
        new Map([
          ...EIS_ARGS,
          ['xpack.inference.http.proxy.host', 'other'],
          ['xpack.inference.http.proxy.port', '8080'],
        ]),
        env
      )
    ).toEqual([]);
  });
});

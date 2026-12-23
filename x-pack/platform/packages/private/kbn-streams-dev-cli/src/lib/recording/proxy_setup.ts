/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { PORTS } from '../../config/constants';
import { flattenKibanaConfig } from '../../config/kibana_dev_config';

export const DISTRIBUTOR_URL_SETTING = 'xpack.streams.distributor.url';

/** Where Kibana must send its distributor calls while `record` runs. */
export const RECORDING_PROXY_URL = `http://localhost:${PORTS.recordingProxy}`;
/** Where the proxy forwards them. */
export const DISTRIBUTOR_URL = `https://localhost:${PORTS.distributor}`;

/** File contents of the client certificate the distributor expects. */
export interface TlsPaths {
  certificate?: string;
  key?: string;
  certificateAuthorities?: string;
}

const SSL_SETTINGS: ReadonlyArray<[keyof TlsPaths, string]> = [
  ['certificate', 'xpack.streams.distributor.ssl.certificate'],
  ['key', 'xpack.streams.distributor.ssl.key'],
  ['certificateAuthorities', 'xpack.streams.distributor.ssl.certificateAuthorities'],
];

/** Reads the paths of `xpack.streams.distributor.ssl.*` from a parsed `kibana.dev.yml`. */
export const readDistributorSslPaths = (devConfig: unknown): TlsPaths => {
  const flattened = flattenKibanaConfig(devConfig);
  return Object.fromEntries(
    SSL_SETTINGS.flatMap(([name, setting]) => {
      const value = flattened[setting];
      return typeof value === 'string' ? [[name, value]] : [];
    })
  );
};

/**
 * What `record` needs from `kibana.dev.yml`: the distributor URL points at the proxy, so the
 * proxy sees the publish, and the client certificate is set, so the proxy can present it.
 * Returns what to fix, or nothing when the setup is right.
 */
export const findProxySetupProblem = (devConfig: unknown): string | undefined => {
  const flattened = flattenKibanaConfig(devConfig);
  const actual = flattened[DISTRIBUTOR_URL_SETTING];
  const { certificate, key } = readDistributorSslPaths(devConfig);

  if (actual !== RECORDING_PROXY_URL) {
    return (
      `Kibana sends its distributor calls to ${actual === undefined ? 'nothing' : String(actual)}, ` +
      `so the recording proxy would see no publish. Set this in config/kibana.dev.yml, restart Kibana, ` +
      `and set it back to ${DISTRIBUTOR_URL} when you are done:\n` +
      `  ${DISTRIBUTOR_URL_SETTING}: "${RECORDING_PROXY_URL}"`
    );
  }
  if (certificate === undefined || key === undefined) {
    return (
      'The proxy presents the client certificate of Kibana to the distributor, and ' +
      'config/kibana.dev.yml sets no xpack.streams.distributor.ssl.certificate or ' +
      'xpack.streams.distributor.ssl.key. Run `status` to see the settings the CLI expects.'
    );
  }
  return undefined;
};

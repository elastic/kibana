/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DistributorRecording, RecordedExchange } from '@kbn/streams-recordings';
import { DISTRIBUTOR_URL, RECORDING_PROXY_URL } from '../../config/constants';
import { flattenKibanaConfig } from '../../config/kibana_dev_config';

/** Paths of the client certificate the distributor expects. */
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
 * The proxy presents Kibana's client certificate to the distributor, and only `kibana.dev.yml`
 * says where it is. Returns what to fix, or nothing when the settings are there.
 */
export const findClientCertificateProblem = (devConfig: unknown): string | undefined => {
  const { certificate, key } = readDistributorSslPaths(devConfig);
  return certificate === undefined || key === undefined
    ? 'The proxy presents the client certificate of Kibana to the distributor, and ' +
        'config/kibana.dev.yml sets no xpack.streams.distributor.ssl.certificate or ' +
        'xpack.streams.distributor.ssl.key. Run `status` to see the settings the CLI expects.'
    : undefined;
};

const isValidateExchange = ({ method, pathTemplate }: RecordedExchange): boolean =>
  method === 'POST' && pathTemplate === '/v1/units/validate';

/** What to tell someone whose Kibana does not send its distributor calls to the proxy. */
export const PROXY_NOT_REACHED_MESSAGE =
  `Kibana did not send its distributor validation through the recording proxy (${RECORDING_PROXY_URL}), ` +
  'so the recording would hold nothing. Point Kibana at the proxy and restart it, with either:\n' +
  `  - this line in config/kibana.dev.yml (set it back to ${DISTRIBUTOR_URL} when you are done):\n` +
  `      xpack.streams.distributor.url: "${RECORDING_PROXY_URL}"\n` +
  '  - or this flag on the Kibana command line:\n' +
  `      --xpack.streams.distributor.url=${RECORDING_PROXY_URL}`;

/**
 * Checks that Kibana really reaches the proxy, whichever way its distributor URL was set. Kibana
 * validates the unit, which calls the distributor and stores nothing. The proxy captures that call
 * before it answers, so it is in the recording by the time Kibana replies. Returns what to fix, or
 * nothing when the proxy saw the call. A failure of the validation itself is thrown.
 */
export const probeRecordingProxy = async ({
  validate,
  getRecording,
}: {
  validate: () => Promise<unknown>;
  getRecording: () => DistributorRecording;
}): Promise<string | undefined> => {
  await validate();
  return getRecording().exchanges.some(isValidateExchange) ? undefined : PROXY_NOT_REACHED_MESSAGE;
};

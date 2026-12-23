/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { parse } from 'yaml';
import { PORTS } from '../../config/constants';

export const DEFAULT_DISTRIBUTOR_URL = `https://localhost:${PORTS.distributor}`;

/** File paths of the client certificate the distributor expects. */
export interface TlsPaths {
  certificate?: string;
  key?: string;
  certificateAuthorities?: string;
}

export interface ProxyFlags extends TlsPaths {
  port?: number;
  target?: string;
}

export interface ProxyOptions {
  port: number;
  targetUrl: string;
  tlsPaths: TlsPaths;
}

const SSL_SETTINGS: ReadonlyArray<[keyof TlsPaths, string]> = [
  ['certificate', 'xpack.streams.distributor.ssl.certificate'],
  ['key', 'xpack.streams.distributor.ssl.key'],
  ['certificateAuthorities', 'xpack.streams.distributor.ssl.certificateAuthorities'],
];

/** Reads the flat `xpack.streams.distributor.ssl.*` keys that `kibana.dev.yml` uses. */
export const readDistributorSslPaths = (devConfigText: string): TlsPaths => {
  const config: unknown = parse(devConfigText);
  if (typeof config !== 'object' || config === null) {
    return {};
  }

  const settings: Record<string, unknown> = { ...config };
  return Object.fromEntries(
    SSL_SETTINGS.flatMap(([name, setting]) => {
      const value = settings[setting];
      return typeof value === 'string' ? [[name, value]] : [];
    })
  );
};

/** A flag wins over the dev config, and the dev config wins over the default. */
export const resolveProxyOptions = ({
  flags,
  devConfigText = '',
}: {
  flags: ProxyFlags;
  devConfigText?: string;
}): ProxyOptions => {
  const fromConfig = readDistributorSslPaths(devConfigText);

  return {
    port: flags.port ?? PORTS.recordingProxy,
    targetUrl: flags.target ?? DEFAULT_DISTRIBUTOR_URL,
    tlsPaths: {
      certificate: flags.certificate ?? fromConfig.certificate,
      key: flags.key ?? fromConfig.key,
      certificateAuthorities: flags.certificateAuthorities ?? fromConfig.certificateAuthorities,
    },
  };
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { parse } from 'yaml';
import {
  RECORD_START_PATH,
  RECORD_STOP_PATH,
  startRecordingProxy,
} from '../distributor/recording_proxy';

export const DEFAULT_PROXY_PORT = 18444;
/** The port that the dev stack forwards to streams-config-distributor. */
export const DEFAULT_DISTRIBUTOR_URL = 'https://localhost:18443';
export const DEFAULT_DEV_CONFIG_PATH = 'config/kibana.dev.yml';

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
    port: flags.port ?? DEFAULT_PROXY_PORT,
    targetUrl: flags.target ?? DEFAULT_DISTRIBUTOR_URL,
    tlsPaths: {
      certificate: flags.certificate ?? fromConfig.certificate,
      key: flags.key ?? fromConfig.key,
      certificateAuthorities: flags.certificateAuthorities ?? fromConfig.certificateAuthorities,
    },
  };
};

const readIfSet = (path: string | undefined): string | undefined =>
  path === undefined ? undefined : readFileSync(path, 'utf8');

/** Starts the recording proxy and keeps it running until the process is interrupted. */
export const runProxyCommand = async ({
  flags,
  devConfigPath = DEFAULT_DEV_CONFIG_PATH,
  log = (message) => {
    process.stdout.write(`${message}\n`);
  },
}: {
  flags: ProxyFlags;
  devConfigPath?: string;
  log?: (message: string) => void;
}): Promise<void> => {
  let devConfigText: string | undefined;
  try {
    devConfigText = readFileSync(devConfigPath, 'utf8');
  } catch {
    log(`No dev config at ${devConfigPath}. Pass --cert, --key and --ca to use mTLS.`);
  }

  const { port, targetUrl, tlsPaths } = resolveProxyOptions({ flags, devConfigText });
  const proxy = await startRecordingProxy({
    targetUrl,
    port,
    tls: {
      certificate: readIfSet(tlsPaths.certificate),
      key: readIfSet(tlsPaths.key),
      certificateAuthorities: readIfSet(tlsPaths.certificateAuthorities),
    },
  });

  const base = `http://localhost:${proxy.port}`;
  log(`Recording proxy: ${base} -> ${targetUrl}`);
  log(`Client certificate: ${tlsPaths.certificate ?? 'none'}`);
  log(`Point xpack.streams.distributor.url at ${base} and restart Kibana.`);
  log(`Start capture: curl -X POST ${base}${RECORD_START_PATH}`);
  log(`Stop capture:  curl -X POST ${base}${RECORD_STOP_PATH}`);

  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  await proxy.close();
};

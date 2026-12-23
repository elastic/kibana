/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import type { DevEnvironment } from '../../lib/environment';
import { getKibanaDevConfigPath } from '../../config/kibana_dev_config';
import type { ProxyFlags } from '../../lib/recording/proxy_options';
import { resolveProxyOptions } from '../../lib/recording/proxy_options';
import {
  RECORD_START_PATH,
  RECORD_STOP_PATH,
  startRecordingProxy,
} from '../../lib/recording/recording_proxy';

const readIfSet = (path: string | undefined): string | undefined =>
  path === undefined ? undefined : readFileSync(path, 'utf8');

/** Starts the recording proxy and keeps it running until the process is interrupted. */
export const runProxyTask = async (
  { settings, log }: DevEnvironment,
  flags: ProxyFlags
): Promise<void> => {
  const devConfigPath = getKibanaDevConfigPath(settings);
  let devConfigText: string | undefined;
  try {
    devConfigText = readFileSync(devConfigPath, 'utf8');
  } catch {
    log.warning(`No dev config at ${devConfigPath}. Pass --cert, --key and --ca to use mTLS.`);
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
  log.info(`Recording proxy: ${base} -> ${targetUrl}`);
  log.info(`Client certificate: ${tlsPaths.certificate ?? 'none'}`);
  log.info(`Point xpack.streams.distributor.url at ${base} and restart Kibana.`);
  log.info(`Start capture: curl -X POST ${base}${RECORD_START_PATH}`);
  log.info(`Stop capture:  curl -X POST ${base}${RECORD_STOP_PATH}`);

  await new Promise<void>((resolve) => {
    process.once('SIGINT', resolve);
    process.once('SIGTERM', resolve);
  });
  await proxy.close();
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { extract } from '@kbn/dev-utils';
import { REPO_ROOT } from '@kbn/repo-info';
import type { ToolingLog } from '@kbn/tooling-log';
import { createHash } from 'crypto';
import Fs from 'fs';
import Path from 'path';
import { Readable } from 'stream';
import { pipeline } from 'stream/promises';

const RELEASES_BASE_URL = 'https://artifacts.elastic.co/downloads';
const BASE_BUILDS_DIR = Path.resolve(REPO_ROOT, 'data', 'scout_upgrade', 'base_builds');

const RELEASE_OS: Partial<Record<NodeJS.Platform, string>> = { darwin: 'darwin', linux: 'linux' };
const RELEASE_ARCH: Partial<Record<NodeJS.Architecture, string>> = {
  arm64: 'aarch64',
  x64: 'x86_64',
};

/** Returns the `<os>-<arch>` part of a release archive name for this machine. */
export const getReleasePlatform = (
  platform: NodeJS.Platform = process.platform,
  arch: NodeJS.Architecture = process.arch
): string => {
  const releaseOs = RELEASE_OS[platform];
  const releaseArch = RELEASE_ARCH[arch];
  if (!releaseOs || !releaseArch) {
    throw new Error(`Upgrade tests have no released builds for ${platform} ${arch}`);
  }
  return `${releaseOs}-${releaseArch}`;
};

/** The `KBN_ES_SNAPSHOT_URL` value that makes kbn-es install a released Elasticsearch. */
export const getReleasedEsUrlTemplate = (version: string): string =>
  `${RELEASES_BASE_URL}/elasticsearch/{name}-${version}-{os}-${getReleasePlatform().split('-')[1]}.{ext}`;

const sha512OfFile = async (filePath: string): Promise<string> => {
  const hash = createHash('sha512');
  await pipeline(Fs.createReadStream(filePath), hash);
  return hash.digest('hex');
};

const download = async (url: string, destination: string): Promise<void> => {
  const response = await fetch(url);
  if (!response.ok || !response.body) {
    throw new Error(`Download of ${url} failed with status ${response.status}`);
  }
  const reader = response.body.getReader();
  const chunks = async function* () {
    for (let chunk = await reader.read(); !chunk.done; chunk = await reader.read()) {
      yield chunk.value;
    }
  };
  await pipeline(Readable.from(chunks()), Fs.createWriteStream(destination));
};

/**
 * Returns the install directory of a released Kibana. Downloads and verifies the release once and
 * reuses it on later runs.
 */
export const ensureReleasedKibana = async (log: ToolingLog, version: string): Promise<string> => {
  const archiveName = `kibana-${version}-${getReleasePlatform()}`;
  const installDir = Path.join(BASE_BUILDS_DIR, archiveName);
  const readyMarker = Path.join(installDir, '.scout_upgrade_ready');

  if (Fs.existsSync(readyMarker)) {
    log.info(`[upgrade] using the Kibana ${version} release in ${installDir}`);
    return installDir;
  }

  const url = `${RELEASES_BASE_URL}/kibana/${archiveName}.tar.gz`;
  const archivePath = Path.join(BASE_BUILDS_DIR, `${archiveName}.tar.gz`);
  Fs.rmSync(installDir, { recursive: true, force: true });
  Fs.mkdirSync(installDir, { recursive: true });

  log.info(`[upgrade] downloading ${url}`);
  await download(url, archivePath);

  const checksumResponse = await fetch(`${url}.sha512`);
  if (!checksumResponse.ok) {
    throw new Error(`Download of ${url}.sha512 failed with status ${checksumResponse.status}`);
  }
  const [expectedChecksum] = (await checksumResponse.text()).trim().split(/\s+/);
  const actualChecksum = await sha512OfFile(archivePath);
  if (actualChecksum !== expectedChecksum) {
    Fs.rmSync(archivePath, { force: true });
    throw new Error(`Checksum of ${archivePath} does not match the one published for ${url}`);
  }

  log.info(`[upgrade] extracting ${archivePath}`);
  await extract({ archivePath, targetDir: installDir, stripComponents: 1 });
  Fs.rmSync(archivePath, { force: true });
  Fs.writeFileSync(readyMarker, version);

  return installDir;
};

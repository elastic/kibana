/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { existsSync } from 'fs';
import fs from 'fs/promises';
import path from 'path';
import type { ManifestSource, VendorApiManifest } from './manifest';
import { parseManifest } from './manifest';
import { errorMessage } from '../../emulator/schema/error_message';

export const MANIFEST = 'manifest.json';
export const FIXTURES = 'fixtures.json';
/** The events a connector's vendor sends to Kibana, and what the connector makes of them. */
export const EVENTS = 'events.json';
export const OVERLAY = 'overlay.yaml';
/** The folder of a connector's `vendor_api` that holds its recorded vendor responses. */
export const RECORDINGS = 'recordings';

const SNAPSHOT_EXTENSIONS: Partial<Record<ManifestSource['format'], string>> = {
  graphql: 'graphql',
  mcp: 'mcp.json',
  openrpc: 'openrpc.json',
  'zabbix-html': 'openrpc.json',
  'bitdefender-html': 'openrpc.json',
};

export const snapshotFile = (source: string, format?: ManifestSource['format']) =>
  path.join('snapshots', `${source}.${(format && SNAPSHOT_EXTENSIONS[format]) ?? 'openapi.json'}`);

export interface VendorApiLog {
  readonly info: (message: string) => void;
  readonly warning: (message: string) => void;
}

export const SILENT_LOG: VendorApiLog = { info: () => {}, warning: () => {} };

/** Reads a file that may not exist yet. */
export const readOptional = async (file: string): Promise<string | undefined> => {
  try {
    return await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') {
      return undefined;
    }
    throw error;
  }
};

/** A `fetchText` for runs that only read committed snapshots: any fetch fails, saying `why`. */
export const offlineFetch =
  (why: string) =>
  async (url: string): Promise<string> => {
    throw new Error(`${url} was fetched, but ${why}`);
  };

/** Whether a connector's `vendor_api` folder has a manifest, so the connector is recorded. */
export const hasManifest = (directory: string): boolean =>
  existsSync(path.join(directory, MANIFEST));

/** Whether a connector's `vendor_api` folder has event fixtures, so the emulator can send its events. */
export const hasEvents = (directory: string): boolean => existsSync(path.join(directory, EVENTS));

/**
 * The manifest in a connector's `vendor_api` folder, or `undefined` when it has none.
 *
 * Only a missing file means "not recorded". A malformed manifest, or one the schema no longer
 * accepts, fails: the error names the file, as the JSON or schema message alone doesn't say whose
 * it is.
 */
export const readManifest = async (directory: string): Promise<VendorApiManifest | undefined> => {
  const file = path.join(directory, MANIFEST);
  const text = await readOptional(file);
  if (text === undefined) {
    return undefined;
  }
  try {
    return parseManifest(text);
  } catch (error) {
    throw new Error(`${file}: ${errorMessage(error)}`, { cause: error });
  }
};

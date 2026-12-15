/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import path from 'path';
import type { ConnectorSpec } from '../../../connector_spec';

export interface FoundConnector {
  readonly connector: ConnectorSpec;
  /** The connector's `vendor_api` folder. */
  readonly directory: string;
  /** The module that exports it, without extension: its owners are the connector's owners. */
  readonly specModule: string;
}

const SRC = path.resolve(__dirname, '../../..');
// `export * from './specs/…'` and named re-exports such as `export { ThreatQ } from './specs/…'`.
const SPEC_EXPORT = /^export (?:\*|\{[^}]*\}) from '\.\/(specs\/[^']+)';$/gm;
const UNWRITTEN_CONNECTOR_ID = /^\.[a-z0-9]+(?:[-_][a-z0-9]+)*$/;

const isConnectorSpec = (value: unknown): value is ConnectorSpec =>
  typeof value === 'object' &&
  value !== null &&
  'metadata' in value &&
  'actions' in value &&
  typeof (value as ConnectorSpec).metadata?.id === 'string';

/** Every connector exported from `all_specs.ts`, with its `vendor_api` folder. */
export const listConnectors = async (): Promise<FoundConnector[]> => {
  const index = await fs.readFile(path.join(SRC, 'all_specs.ts'), 'utf8');
  const found: FoundConnector[] = [];
  for (const [, modulePath] of index.matchAll(SPEC_EXPORT)) {
    const exports: Record<string, unknown> = await import(path.join(SRC, modulePath));
    const directory = path.join(SRC, path.dirname(modulePath), 'vendor_api');
    for (const connector of Object.values(exports).filter(isConnectorSpec)) {
      found.push({ connector, directory, specModule: path.join(SRC, modulePath) });
    }
  }
  return found;
};

const toConnectorId = (id: string): string => (id.startsWith('.') ? id : `.${id}`);

const findRegistered = async (wanted: string): Promise<FoundConnector | undefined> =>
  (await listConnectors()).find(({ connector }) => connector.metadata.id === wanted);

/** Finds a connector by `metadata.id` (with or without the leading dot) and its `vendor_api` folder. */
export const findConnector = async (id: string): Promise<FoundConnector> => {
  const wanted = toConnectorId(id);
  const match = await findRegistered(wanted);
  if (!match) {
    throw new Error(`No connector in all_specs.ts has metadata.id "${wanted}"`);
  }
  return match;
};

/**
 * The `vendor_api` folder of a connector, which may not be written yet: spec folders are named
 * after the id, with underscores for its hyphens, so `.azure-blob` is in `specs/azure_blob`.
 */
export const findVendorApiDirectory = async (id: string): Promise<string> => {
  const wanted = toConnectorId(id);
  const match = await findRegistered(wanted);
  if (match) {
    return match.directory;
  }
  if (!UNWRITTEN_CONNECTOR_ID.test(wanted)) {
    throw new Error(`"${wanted}" is not a connector id, such as .datadog or .azure-blob`);
  }
  return path.join(SRC, 'specs', wanted.slice(1).replace(/-/g, '_'), 'vendor_api');
};

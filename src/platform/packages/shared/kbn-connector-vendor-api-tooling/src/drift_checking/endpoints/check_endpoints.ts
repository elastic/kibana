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
import type { EndpointsFile } from '@kbn/connector-specs/server';
import { addOption, endpointsFileSchema } from '@kbn/connector-specs/server';
import { errorMessage } from '../../emulator/schema/error_message';
import type { EndpointsDrift } from './compare_endpoints';
import { compareEndpoints } from './compare_endpoints';
import { rejectedValues } from './compare_values';
import { ENDPOINT_EXTRACTORS } from './extractors';

export const ENDPOINTS_FILE = 'endpoints.json';

/** A connector's `endpoints.json`, next to its `vendor_api` folder; undefined when it has none. */
export const readEndpointsFile = async (
  vendorApiDirectory: string
): Promise<EndpointsFile | undefined> => {
  const file = path.join(path.dirname(vendorApiDirectory), ENDPOINTS_FILE);
  let text: string;
  try {
    text = await fs.readFile(file, 'utf8');
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === 'ENOENT') return undefined;
    throw error;
  }
  return endpointsFileSchema.parse(JSON.parse(text));
};

/**
 * Compares a connector's declared hosts with the vendor's published ones. Undefined when the file
 * has no `source` to compare with. A source that fails to load or parse is a result, not an
 * error: it needs a person, as the vendor may have moved the page.
 */
export const detectEndpointsDrift = async ({
  vendorApiDirectory,
  fetchText,
}: {
  readonly vendorApiDirectory: string;
  readonly fetchText: (url: string) => Promise<string>;
}): Promise<EndpointsDrift | undefined> => {
  const file = await readEndpointsFile(vendorApiDirectory);
  const { source } = file ?? {};
  if (!file || !source) return undefined;
  const { url, extractor, accepted } = source;
  const failed = (status: 'unparsable' | 'unreachable', error: string): EndpointsDrift => ({
    status,
    url,
    added: [],
    review: [],
    error,
  });
  const extract = ENDPOINT_EXTRACTORS[extractor];
  if (!extract) return failed('unparsable', `No extractor named "${extractor}".`);
  let text: string;
  try {
    text = await fetchText(url);
  } catch (error) {
    return failed('unreachable', errorMessage(error));
  }
  const extracted = extract(text);
  if ('error' in extracted) return failed('unparsable', extracted.error);
  const { hosts, values = [] } = extracted;
  const rejected = rejectedValues(file, values);
  // A source that publishes values only (AWS regions) has no hosts to compare the file's with.
  const byHost: EndpointsDrift =
    hosts.length === 0 && values.length > 0
      ? { status: 'unchanged', url, added: [], review: [] }
      : compareEndpoints(file, hosts, url, accepted);
  return rejected.length === 0
    ? byHost
    : { ...byHost, status: 'changed', review: [...byHost.review, ...rejected] };
};

/**
 * Writes the hosts the vendor added into the connector's `endpoints.json`. Differences that need
 * a person are left alone. Returns the options added, by name.
 */
export const refreshEndpoints = async ({
  vendorApiDirectory,
  fetchText,
  detected,
}: {
  readonly vendorApiDirectory: string;
  readonly fetchText: (url: string) => Promise<string>;
  /** The drift already detected for this connector; read again when left out. */
  readonly detected?: EndpointsDrift;
}): Promise<readonly string[]> => {
  const drift = detected ?? (await detectEndpointsDrift({ vendorApiDirectory, fetchText }));
  const file = await readEndpointsFile(vendorApiDirectory);
  if (!drift || !file || drift.added.length === 0) return [];
  const updated = drift.added.reduce(
    (current, { key, plan }) => addOption(current, key, plan),
    file
  );
  const target = path.join(path.dirname(vendorApiDirectory), ENDPOINTS_FILE);
  const original = JSON.parse(await fs.readFile(target, 'utf8')) as {
    variables?: Record<string, unknown>;
  };
  // The file's own keys stay as written; the variables of included sets stay in their sets.
  const variables = Object.fromEntries(
    Object.entries(updated.variables ?? {}).filter(([name]) => name in (original.variables ?? {}))
  );
  await fs.writeFile(
    target,
    `${JSON.stringify(
      {
        ...original,
        ...(original.variables ? { variables } : {}),
        combinations: updated.combinations,
      },
      null,
      2
    )}\n`
  );
  return drift.added.map(({ key }) => key);
};

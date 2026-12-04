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
import { vendorApiExemptionsSchema } from './exemptions';
import { listConnectors } from '../common/find_connector';
import { parseManifest } from '../common/manifest';
import { readOptional } from '../spec/load_vendor_specs';
import type { ConnectorCoverageDocument } from './connector_coverage';
import { buildCoverageDocument, getAuthTypeFacts } from './connector_coverage';

const EXEMPTIONS = path.resolve(__dirname, '../vendor_api_exemptions.json');

const exists = (file: string): Promise<boolean> =>
  fs.access(file).then(
    () => true,
    () => false
  );

const hasFiles = (directory: string): Promise<boolean> =>
  fs.readdir(directory).then(
    (entries) => entries.length > 0,
    () => false
  );

/**
 * The connector's committed manifest, or `undefined` when it has none.
 *
 * Only a missing file means "not recorded". A malformed manifest, or one the schema no longer
 * accepts, fails the run: swallowing it would report the connector as unrecorded and send the
 * dashboard wrong data with no error. The error names the file, because one bad manifest stops
 * the report for all of them and the JSON or schema message alone does not say whose it is.
 */
export const readManifest = async (
  directory: string
): Promise<ReturnType<typeof parseManifest> | undefined> => {
  const file = path.join(directory, 'manifest.json');
  const text = await readOptional(file);
  if (text === undefined) return undefined;
  try {
    return parseManifest(text);
  } catch (error) {
    throw new Error(`${file}: ${error instanceof Error ? error.message : String(error)}`, {
      cause: error,
    });
  }
};

/** One coverage document per connector in `all_specs.ts`, read from its committed artifacts. */
export const collectCoverage = async (
  repositoryRoot: string
): Promise<ConnectorCoverageDocument[]> => {
  const exemptions = vendorApiExemptionsSchema.parse(
    JSON.parse(await fs.readFile(EXEMPTIONS, 'utf8'))
  );
  const documents: ConnectorCoverageDocument[] = [];
  for (const { connector, directory } of await listConnectors()) {
    const manifest = await readManifest(directory);
    documents.push(
      buildCoverageDocument({
        spec: connector,
        manifest,
        exemption: exemptions[connector.metadata.id],
        facts: {
          authTypes: getAuthTypeFacts(connector),
          hasFixtures: await exists(path.join(directory, 'fixtures.json')),
          hasRecordings: await hasFiles(path.join(directory, 'recordings')),
          hasEmulatorResponses: await exists(path.join(directory, 'emulator_responses.json')),
          specDirectory: path.relative(repositoryRoot, path.dirname(directory)),
        },
      })
    );
  }
  return documents;
};

/** One document per line (NDJSON), or all of them in one indented JSON array. */
export const serializeCoverage = (
  documents: readonly ConnectorCoverageDocument[],
  { asJson }: { asJson: boolean }
): string =>
  asJson
    ? `${JSON.stringify(documents, null, 2)}\n`
    : documents.map((document) => `${JSON.stringify(document)}\n`).join('');

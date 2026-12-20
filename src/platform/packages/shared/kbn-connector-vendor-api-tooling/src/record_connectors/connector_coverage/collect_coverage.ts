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
import { readExemptions } from './exemptions';
import { listConnectors } from '../../shared/common/find_connector';
import { FIXTURES, readManifest, RECORDINGS } from '../../shared/common/vendor_api_files';
import type { ConnectorCoverageDocument } from './connector_coverage';
import { buildCoverageDocument, getAuthTypeFacts } from './connector_coverage';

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

/** One coverage document per connector in `all_specs.ts`, read from its committed artifacts. */
export const collectCoverage = async (
  repositoryRoot: string
): Promise<ConnectorCoverageDocument[]> => {
  const exemptions = readExemptions();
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
          hasFixtures: await exists(path.join(directory, FIXTURES)),
          hasRecordings: await hasFiles(path.join(directory, RECORDINGS)),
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

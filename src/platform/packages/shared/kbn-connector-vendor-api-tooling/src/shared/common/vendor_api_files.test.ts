/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import fs from 'fs/promises';
import os from 'os';
import path from 'path';
import { readManifest } from './vendor_api_files';

describe('readManifest', () => {
  let directory: string;

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'connector-coverage-'));
  });

  afterEach(async () => {
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('reports no manifest when the connector has none', async () => {
    await expect(readManifest(directory)).resolves.toBeUndefined();
  });

  it('fails on a malformed manifest rather than reporting the connector as unrecorded', async () => {
    await fs.writeFile(path.join(directory, 'manifest.json'), '{ "sources": ');

    await expect(readManifest(directory)).rejects.toThrow(path.join(directory, 'manifest.json'));
  });

  it('fails on a manifest the schema rejects, naming the file', async () => {
    await fs.writeFile(
      path.join(directory, 'manifest.json'),
      JSON.stringify({ sources: 'not an object', operations: {} })
    );

    await expect(readManifest(directory)).rejects.toThrow(path.join(directory, 'manifest.json'));
  });
});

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
import { parseManifest } from '../common/manifest';
import { HttpStatusError, isNotFound } from './http_status_error';
import { credentialVariable, fetchTextForSources } from './source_credentials';

const SPEC = 'https://gated.example.com/openapi.json';
const MISSING = 'https://gated.example.com/missing.json';
const OPEN = 'https://open.example.com/schema.json';
const manifest = parseManifest(
  JSON.stringify({
    sources: {
      v1: {
        format: 'openapi',
        url: SPEC,
        authenticated: { secret: 'vendor' },
        fetchedAt: '2026-12-01T00:00:00.000Z',
      },
    },
    operations: {},
  })
);

describe('saved specs', () => {
  const variable = credentialVariable('vendor');
  const fetchText = jest.fn(async (url: string) => `open ${url}`);
  let directory: string;

  const save = (fetchWithHeaders: (url: string) => Promise<string>) =>
    fetchTextForSources(manifest, {
      fetchText,
      fetchWithHeaders,
      savedSpecs: { directory, mode: 'save' },
    });
  const read = () =>
    fetchTextForSources(manifest, { fetchText, savedSpecs: { directory, mode: 'read' } });

  beforeEach(async () => {
    directory = await fs.mkdtemp(path.join(os.tmpdir(), 'saved-specs-'));
    process.env[variable] = 'secret-token';
    fetchText.mockClear();
  });

  afterEach(async () => {
    delete process.env[variable];
    await fs.rm(directory, { recursive: true, force: true });
  });

  it('serves a run without credentials what a run with them fetched', async () => {
    expect(await save(async () => 'gated')(SPEC)).toBe('gated');
    delete process.env[variable];

    expect(await read()(SPEC)).toBe('gated');
    expect(fetchText).not.toHaveBeenCalled();
  });

  it('saves only what authenticated origins answer, and never the credential', async () => {
    const fetchSpec = save(async () => 'gated');
    await fetchSpec(SPEC);
    await fetchSpec(OPEN);

    const files = await fs.readdir(directory);
    expect(files).toHaveLength(1);
    expect(await fs.readFile(path.join(directory, files[0]), 'utf8')).not.toContain('secret-token');
    expect(await read()(OPEN)).toBe(`open ${OPEN}`);
  });

  it('repeats how a fetch failed, so an expired credential is reported as one', async () => {
    const refuse = save(async (url) => {
      throw url === SPEC
        ? new HttpStatusError(401, 'Unauthorized')
        : new HttpStatusError(404, 'Not Found');
    });
    await expect(refuse(SPEC)).rejects.toThrow(/^credential expired:/);
    await expect(refuse(MISSING)).rejects.toThrow('404 Not Found');

    await expect(read()(SPEC)).rejects.toThrow(/^credential expired:/);
    const missing = await read()(MISSING).catch((error: unknown) => error);
    expect(isNotFound(missing)).toBe(true);
    expect((missing as Error).message).toBe('404 Not Found');
  });

  it('fails for a document that was not saved, without fetching it', async () => {
    await expect(read()(SPEC)).rejects.toThrow('is not among the saved specs');
    expect(fetchText).not.toHaveBeenCalled();
  });
});

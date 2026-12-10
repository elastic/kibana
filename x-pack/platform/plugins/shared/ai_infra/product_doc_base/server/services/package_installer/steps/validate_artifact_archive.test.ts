/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createCipheriv, createHash } from 'crypto';
import { gzipSync } from 'zlib';
import type { ZipArchive } from '../utils/zip_archive';
import {
  validateArtifactArchive,
  validateEncryptedArtifactContent,
  validateOpenApiArtifactArchive,
} from './validate_artifact_archive';

const createMockArchive = (entryPaths: string[]): ZipArchive => {
  return {
    hasEntry: (entryPath) => entryPaths.includes(entryPath),
    getEntryPaths: () => entryPaths,
    getEntryContent: () => {
      throw new Error('non implemented');
    },
    close: () => undefined,
  };
};

describe('validateArtifactArchive', () => {
  it('validates that the archive contains all the mandatory files', () => {
    const archive = createMockArchive([
      'manifest.json',
      'mappings.json',
      'content/content-1.ndjson',
    ]);

    const validation = validateArtifactArchive(archive);

    expect(validation).toEqual({ valid: true });
  });

  it('validates an archive whose content files are all encrypted', () => {
    const archive = createMockArchive([
      'manifest.json',
      'mappings.json',
      'content/content-1.ndjson.enc',
    ]);

    expect(validateArtifactArchive(archive)).toEqual({ valid: true });
  });

  it('does not validate if the archive does not contain a manifest', () => {
    const archive = createMockArchive(['something.txt']);

    const validation = validateArtifactArchive(archive, {
      archivePath: '/tmp/kb-product-doc-kibana-8.18.zip',
    });

    expect(validation).toEqual({
      valid: false,
      error:
        'Manifest file not found: File not found at path [manifest.json] in archive [/tmp/kb-product-doc-kibana-8.18.zip]',
    });
  });

  it('does not validate  if the archive does not contain mappings', () => {
    const archive = createMockArchive(['manifest.json']);

    const validation = validateArtifactArchive(archive, {
      archivePath: '/tmp/kb-product-doc-kibana-8.18.zip',
    });

    expect(validation).toEqual({
      valid: false,
      error:
        'Mapping file not found: File not found at path [mappings.json] in archive [/tmp/kb-product-doc-kibana-8.18.zip]',
    });
  });

  it('does not validate  if the archive does not contain content files', () => {
    const archive = createMockArchive(['manifest.json', 'mappings.json']);

    const validation = validateArtifactArchive(archive, {
      archivePath: '/tmp/kb-product-doc-kibana-8.18.zip',
    });

    expect(validation).toEqual({
      valid: false,
      error: 'No content files were found in archive [/tmp/kb-product-doc-kibana-8.18.zip]',
    });
  });
});

describe('validateOpenApiArtifactArchive', () => {
  const validOpenApiEntries = [
    'elasticsearch/manifest.json',
    'elasticsearch/mappings.json',
    'elasticsearch/content/content-1.ndjson',
    'kibana/manifest.json',
    'kibana/mappings.json',
    'kibana/content/content-1.ndjson',
  ];

  it('validates that the archive contains nested files for each OpenAPI product', () => {
    const archive = createMockArchive(validOpenApiEntries);

    expect(validateOpenApiArtifactArchive(archive)).toEqual({ valid: true });
  });

  it('does not validate OpenAPI archives with a product-doc root layout', () => {
    const archive = createMockArchive([
      'manifest.json',
      'mappings.json',
      'content/content-1.ndjson',
    ]);

    const validation = validateOpenApiArtifactArchive(archive, {
      archivePath: '/tmp/kb-product-doc-openapi-9.5.zip',
    });

    expect(validation).toEqual({
      valid: false,
      error:
        'Manifest file not found: File not found at path [elasticsearch/manifest.json] in archive [/tmp/kb-product-doc-openapi-9.5.zip]',
    });
  });

  it('does not validate if a product is missing mappings', () => {
    const archive = createMockArchive([
      'elasticsearch/manifest.json',
      'elasticsearch/mappings.json',
      'elasticsearch/content/content-1.ndjson',
      'kibana/manifest.json',
      'kibana/content/content-1.ndjson',
    ]);

    const validation = validateOpenApiArtifactArchive(archive, {
      archivePath: '/tmp/kb-product-doc-openapi-9.5.zip',
    });

    expect(validation).toEqual({
      valid: false,
      error:
        'Mapping file not found: File not found at path [kibana/mappings.json] in archive [/tmp/kb-product-doc-openapi-9.5.zip]',
    });
  });

  it('does not validate if a product is missing content files', () => {
    const archive = createMockArchive([
      'elasticsearch/manifest.json',
      'elasticsearch/mappings.json',
      'elasticsearch/content/content-1.ndjson',
      'kibana/manifest.json',
      'kibana/mappings.json',
    ]);

    const validation = validateOpenApiArtifactArchive(archive, {
      archivePath: '/tmp/kb-product-doc-openapi-9.5.zip',
    });

    expect(validation).toEqual({
      valid: false,
      error:
        'No content files were found for product [kibana] in archive [/tmp/kb-product-doc-openapi-9.5.zip]',
    });
  });
});

describe('validateEncryptedArtifactContent', () => {
  const createArchiveWithContent = (entries: Record<string, Buffer>): ZipArchive => ({
    hasEntry: (entryPath) => entryPath in entries,
    getEntryPaths: () => Object.keys(entries),
    getEntryContent: async (entryPath) => entries[entryPath],
    close: () => undefined,
  });

  const encryptContentFile = (content: string): Buffer => {
    const key = createHash('sha256').update('ELASTIC').digest();
    const cipher = createCipheriv('aes-256-ecb', key, null);
    return Buffer.concat([cipher.update(gzipSync(Buffer.from(content))), cipher.final()]);
  };

  it('validates an archive whose first encrypted content file can be decrypted', async () => {
    const archive = createArchiveWithContent({
      'manifest.json': Buffer.from('{}'),
      'content/content-0.ndjson.enc': encryptContentFile('{"idx":0}'),
    });

    await expect(validateEncryptedArtifactContent(archive)).resolves.toEqual({ valid: true });
  });

  it('validates an archive without encrypted content files', async () => {
    const archive = createMockArchive(['manifest.json', 'content/content-0.ndjson']);

    await expect(validateEncryptedArtifactContent(archive)).resolves.toEqual({ valid: true });
  });

  it('does not validate an archive whose encrypted content file cannot be decrypted', async () => {
    const archive = createArchiveWithContent({
      'content/content-0.ndjson.enc': Buffer.from('not encrypted content'),
    });

    const validation = await validateEncryptedArtifactContent(archive, {
      archivePath: '/tmp/security-labs-encrypted-2026.07.15-120000.zip',
    });

    expect(validation).toEqual({
      valid: false,
      error: expect.stringContaining(
        'Content file [content/content-0.ndjson.enc] could not be decrypted in archive [/tmp/security-labs-encrypted-2026.07.15-120000.zip]'
      ),
    });
  });
});

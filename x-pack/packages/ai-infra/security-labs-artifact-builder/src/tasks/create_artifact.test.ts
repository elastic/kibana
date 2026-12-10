/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import Path from 'path';
import Fs from 'fs/promises';
import Os from 'os';
import { createDecipheriv, createHash } from 'crypto';
import { gunzipSync } from 'zlib';
import AdmZip from 'adm-zip';
import type { ToolingLog } from '@kbn/tooling-log';
import { createArtifact, encryptContentFile } from './create_artifact';

const decryptContentFile = (encrypted: Buffer): Buffer => {
  const key = createHash('sha256').update('ELASTIC').digest();
  const decipher = createDecipheriv('aes-256-ecb', key, null);
  return gunzipSync(Buffer.concat([decipher.update(encrypted), decipher.final()]));
};

const createLog = (): ToolingLog =>
  ({
    info: jest.fn(),
    error: jest.fn(),
    debug: jest.fn(),
    warning: jest.fn(),
  }) as unknown as ToolingLog;

const CONTENT = '{"title":"test","content":"powershell.exe -WInDo Min"}\n';

describe('encryptContentFile', () => {
  it('produces content that decrypts back to the original', () => {
    const encrypted = encryptContentFile(Buffer.from(CONTENT));
    expect(encrypted.toString('utf-8')).not.toContain('powershell');
    expect(decryptContentFile(encrypted).toString('utf-8')).toEqual(CONTENT);
  });
});

describe('createArtifact', () => {
  let buildFolder: string;
  let targetFolder: string;

  beforeEach(async () => {
    buildFolder = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'security-labs-build-'));
    targetFolder = await Fs.mkdtemp(Path.join(Os.tmpdir(), 'security-labs-target-'));
    await Fs.writeFile(Path.join(buildFolder, 'content-1.ndjson'), CONTENT);
  });

  afterEach(async () => {
    await Fs.rm(buildFolder, { recursive: true, force: true });
    await Fs.rm(targetFolder, { recursive: true, force: true });
  });

  it('writes the timestamped ELSER artifacts and legacy date-only aliases', async () => {
    const log = createLog();

    await createArtifact({
      buildFolder,
      targetFolder,
      version: '2026.07.15-231254',
      log,
    });

    const files = (await Fs.readdir(targetFolder)).sort();
    expect(files).toEqual([
      'index.xml',
      'security-labs-2026.07.15-231254.zip',
      'security-labs-2026.07.15.zip',
      'security-labs-encrypted-2026.07.15-231254.zip',
      'security-labs-encrypted-2026.07.15.zip',
    ]);

    const readArtifact = (name: string) => Fs.readFile(Path.join(targetFolder, name));
    const [timestamped, legacy, encryptedTimestamped, encryptedLegacy] = await Promise.all([
      readArtifact('security-labs-2026.07.15-231254.zip'),
      readArtifact('security-labs-2026.07.15.zip'),
      readArtifact('security-labs-encrypted-2026.07.15-231254.zip'),
      readArtifact('security-labs-encrypted-2026.07.15.zip'),
    ]);
    expect(legacy.equals(timestamped)).toBe(true);
    expect(encryptedLegacy.equals(encryptedTimestamped)).toBe(true);

    const indexXml = await Fs.readFile(Path.join(targetFolder, 'index.xml'), 'utf-8');
    expect(indexXml).toContain('<Key>security-labs-2026.07.15-231254.zip</Key>');
    expect(indexXml).toContain('<Key>security-labs-2026.07.15.zip</Key>');
    expect(indexXml).toContain('<Key>security-labs-encrypted-2026.07.15-231254.zip</Key>');
    expect(indexXml).toContain('<Key>security-labs-encrypted-2026.07.15.zip</Key>');
  });

  it('writes plaintext content files to the plaintext artifact and encrypted ones to the encrypted artifact', async () => {
    const log = createLog();

    await createArtifact({
      buildFolder,
      targetFolder,
      version: '2026.07.15-231254',
      log,
    });

    const plaintext = new AdmZip(Path.join(targetFolder, 'security-labs-2026.07.15-231254.zip'));
    expect(plaintext.readAsText('content/content-1.ndjson')).toEqual(CONTENT);
    expect(plaintext.getEntry('content/content-1.ndjson.enc')).toBeNull();

    const encrypted = new AdmZip(
      Path.join(targetFolder, 'security-labs-encrypted-2026.07.15-231254.zip')
    );
    expect(encrypted.getEntry('content/content-1.ndjson')).toBeNull();
    expect(encrypted.getEntry('manifest.json')).not.toBeNull();
    expect(encrypted.getEntry('mappings.json')).not.toBeNull();
    const encryptedContent = encrypted.readFile('content/content-1.ndjson.enc');
    expect(encryptedContent).not.toBeNull();
    expect(decryptContentFile(encryptedContent!).toString('utf-8')).toEqual(CONTENT);
  });

  it('does not write a legacy alias for non-ELSER artifacts', async () => {
    const log = createLog();

    await createArtifact({
      buildFolder,
      targetFolder,
      version: '2026.07.15-231254',
      inferenceId: '.jina-embeddings-v5-text-small',
      log,
    });

    const files = (await Fs.readdir(targetFolder)).sort();
    expect(files).toEqual([
      'index.xml',
      'security-labs-2026.07.15-231254--.jina-embeddings-v5-text-small.zip',
      'security-labs-encrypted-2026.07.15-231254--.jina-embeddings-v5-text-small.zip',
    ]);
  });

  it('does not duplicate when the version is already date-only', async () => {
    const log = createLog();

    await createArtifact({
      buildFolder,
      targetFolder,
      version: '2026.07.15',
      log,
    });

    const files = (await Fs.readdir(targetFolder)).sort();
    expect(files).toEqual([
      'index.xml',
      'security-labs-2026.07.15.zip',
      'security-labs-encrypted-2026.07.15.zip',
    ]);
  });
});

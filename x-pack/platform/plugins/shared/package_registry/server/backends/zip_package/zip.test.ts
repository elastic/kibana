/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import yazl from 'yazl';
import { openZip } from './zip';

const buildZip = (files: Array<[string, string]>): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const zip = new yazl.ZipFile();
    for (const [path, content] of files) {
      zip.addBuffer(Buffer.from(content), path);
    }
    zip.end();
    const chunks: Buffer[] = [];
    zip.outputStream.on('data', (chunk: Buffer) => chunks.push(chunk));
    zip.outputStream.on('error', reject);
    zip.outputStream.on('end', () => resolve(Buffer.concat(chunks)));
  });

// yazl refuses unsafe names, so the zip gets a placeholder of the same length, replaced after.
const buildZipWithEntryName = async (name: string): Promise<Buffer> => {
  const placeholder = 'p'.repeat(name.length);
  const zip = await buildZip([[placeholder, 'data']]);
  let at = zip.indexOf(placeholder);
  while (at !== -1) {
    zip.write(name, at);
    at = zip.indexOf(placeholder, at + name.length);
  }
  return zip;
};

describe('openZip', () => {
  it('indexes the files, and reads one when asked', async () => {
    const archive = await openZip(
      await buildZip([
        ['pkg/a.txt', 'a'],
        ['pkg/b/c.txt', 'c'],
      ])
    );

    expect([...archive.entries.keys()]).toEqual(['pkg/a.txt', 'pkg/b/c.txt']);
    const entry = archive.entries.get('pkg/b/c.txt');
    expect(entry && (await archive.read(entry)).toString()).toBe('c');
  });

  it.each([
    ['a parent folder', 'pkg/../../evil.txt'],
    ['an absolute path', '/etc/evil.txt'],
  ])('rejects an entry name with %s', async (_, name) => {
    await expect(openZip(await buildZipWithEntryName(name))).rejects.toThrow();
  });

  it('rejects a zip that lists a file twice', async () => {
    const zip = await buildZip([
      ['pkg/a.txt', 'first'],
      ['pkg/a.txt', 'second'],
    ]);

    await expect(openZip(zip)).rejects.toThrow('The package zip lists pkg/a.txt more than once');
  });

  it('rejects bytes that are not a zip', async () => {
    await expect(openZip(Buffer.from('not a zip'))).rejects.toThrow();
  });
});

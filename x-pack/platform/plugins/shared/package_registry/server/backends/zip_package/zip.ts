/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import yauzl from 'yauzl';

export interface ZipArchive {
  /** File entries by path in the zip. Folders are left out. */
  entries: Map<string, yauzl.Entry>;
  read(entry: yauzl.Entry): Promise<Buffer>;
}

/** Reads the zip's index, without unpacking any file. */
export const openZip = (zip: Buffer): Promise<ZipArchive> =>
  new Promise((resolve, reject) => {
    yauzl.fromBuffer(zip, { lazyEntries: true }, (openError, zipFile) => {
      if (openError || !zipFile) {
        reject(openError ?? new Error('Unable to open the package zip'));
        return;
      }
      const entries = new Map<string, yauzl.Entry>();
      zipFile.on('error', reject);
      zipFile.on('entry', (entry: yauzl.Entry) => {
        // yauzl already refuses absolute paths, `..` segments and backslashes in names.
        if (entries.has(entry.fileName)) {
          zipFile.close();
          reject(new Error(`The package zip lists ${entry.fileName} more than once`));
          return;
        }
        if (!entry.fileName.endsWith('/')) {
          entries.set(entry.fileName, entry);
        }
        zipFile.readEntry();
      });
      zipFile.on('end', () =>
        resolve({
          entries,
          // yauzl checks that the unpacked size matches the size in the index.
          read: (entry) =>
            new Promise((resolveRead, rejectRead) => {
              zipFile.openReadStream(entry, (streamError, stream) => {
                if (streamError || !stream) {
                  rejectRead(streamError ?? new Error(`Unable to read ${entry.fileName}`));
                  return;
                }
                const chunks: Buffer[] = [];
                stream.on('data', (chunk: Buffer) => chunks.push(chunk));
                stream.on('error', rejectRead);
                stream.on('end', () => resolveRead(Buffer.concat(chunks)));
              });
            }),
        })
      );
      zipFile.readEntry();
    });
  });

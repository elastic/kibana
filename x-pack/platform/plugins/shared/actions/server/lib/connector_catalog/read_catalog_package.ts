/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Readable } from 'stream';
import yauzl from 'yauzl';
import type { Entry, ZipFile } from 'yauzl';
import { CATALOG_PACKAGE_ROOT } from './constants';

const isUnsafePath = (path: string): boolean =>
  path === '' || path.startsWith('/') || path.includes('\\') || path.split('/').includes('..');

const readStream = (stream: Readable, limitBytes: number): Promise<Buffer> =>
  new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    stream.on('data', (chunk: Buffer) => {
      size += chunk.length;
      if (size > limitBytes) {
        stream.destroy(new Error('The connector catalog package is too large when uncompressed'));
        return;
      }
      chunks.push(chunk);
    });
    stream.on('error', reject);
    stream.on('end', () => resolve(Buffer.concat(chunks)));
  });

export const readCatalogPackage = (
  zip: Buffer,
  {
    packageName,
    version,
    maxEntries,
    maxUncompressedBytes,
  }: { packageName: string; version: string; maxEntries: number; maxUncompressedBytes: number }
): Promise<Map<string, Buffer>> =>
  new Promise((resolve, reject) => {
    const prefix = `${packageName}-${version}/${CATALOG_PACKAGE_ROOT}/`;
    const files = new Map<string, Buffer>();
    let entryCount = 0;
    let totalBytes = 0;
    let zipFile: ZipFile | undefined;

    const fail = (error: Error) => {
      zipFile?.close();
      reject(error);
    };

    const readEntry = async (entry: Entry): Promise<void> => {
      entryCount++;
      if (entryCount > maxEntries) {
        throw new Error(`The connector catalog package has more than ${maxEntries} entries`);
      }
      const { fileName } = entry;
      if (fileName.endsWith('/') || !fileName.startsWith(prefix)) {
        return;
      }

      const path = fileName.slice(prefix.length);
      if (isUnsafePath(path)) {
        throw new Error(`The connector catalog package has an unsafe file path "${fileName}"`);
      }
      const remaining = maxUncompressedBytes - totalBytes;
      if (entry.uncompressedSize > remaining) {
        throw new Error('The connector catalog package is too large when uncompressed');
      }
      const stream = await new Promise<Readable>((resolveStream, rejectStream) => {
        zipFile?.openReadStream(entry, (error, readable) =>
          error || !readable
            ? rejectStream(error ?? new Error(`Cannot read "${fileName}"`))
            : resolveStream(readable)
        );
      });
      const content = await readStream(stream, remaining);
      totalBytes += content.length;
      files.set(path, content);
    };

    yauzl.fromBuffer(zip, { lazyEntries: true }, (openError, opened) => {
      if (openError || !opened) {
        reject(openError ?? new Error('Cannot open the connector catalog package'));
        return;
      }
      zipFile = opened;
      opened.on('error', fail);
      opened.on('end', () => {
        opened.close();
        resolve(files);
      });
      opened.on('entry', (entry: Entry) => {
        readEntry(entry).then(() => opened.readEntry(), fail);
      });
      opened.readEntry();
    });
  });

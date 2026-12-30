/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { addAbortSignal } from 'stream';
import yauzl from 'yauzl';

export interface ZipArchive {
  hasEntry(entryPath: string): boolean;
  getEntryPaths(): string[];
  getEntryContent(entryPath: string): Promise<Buffer>;
  close(): void;
}

export const openZipArchive = async (
  archivePath: string,
  signal?: AbortSignal
): Promise<ZipArchive> => {
  signal?.throwIfAborted();
  return new Promise<ZipArchive>((resolve, reject) => {
    const entries: yauzl.Entry[] = [];
    yauzl.open(archivePath, { lazyEntries: true, autoClose: false }, (err, zipFile) => {
      if (err || !zipFile) {
        return reject(err ?? 'No zip file');
      }

      zipFile.on('entry', (entry) => {
        if (signal?.aborted) {
          zipFile.close();
          return reject(signal.reason);
        }
        entries.push(entry);
        zipFile.readEntry();
      });

      zipFile.on('end', () => {
        const archive = new ZipArchiveImpl(entries, zipFile, signal);
        resolve(archive);
      });

      zipFile.on('error', (error) => {
        zipFile.close();
        reject(error);
      });

      zipFile.on('close', () => {});

      zipFile.readEntry();
    });
  });
};

class ZipArchiveImpl implements ZipArchive {
  private readonly zipFile: yauzl.ZipFile;
  private readonly entries: Map<string, yauzl.Entry>;

  constructor(
    entries: yauzl.Entry[],
    zipFile: yauzl.ZipFile,
    private readonly signal?: AbortSignal
  ) {
    this.zipFile = zipFile;
    this.entries = new Map(entries.map((entry) => [entry.fileName, entry]));
  }

  hasEntry(entryPath: string) {
    return this.entries.has(entryPath);
  }

  getEntryPaths() {
    return [...this.entries.keys()];
  }

  getEntryContent(entryPath: string) {
    const foundEntry = this.entries.get(entryPath);
    if (!foundEntry) {
      throw new Error(`Entry ${entryPath} not found in archive`);
    }
    return getZipEntryContent(this.zipFile, foundEntry, this.signal);
  }

  close() {
    this.zipFile.close();
  }
}

const getZipEntryContent = async (
  zipFile: yauzl.ZipFile,
  entry: yauzl.Entry,
  signal?: AbortSignal
): Promise<Buffer> => {
  signal?.throwIfAborted();
  return new Promise((resolve, reject) => {
    zipFile.openReadStream(entry, (err, readStream) => {
      if (err || !readStream) {
        return reject(err ?? new Error(`Could not open ${entry.fileName}`));
      }
      const chunks: Buffer[] = [];
      readStream.on('error', reject);
      if (signal) {
        addAbortSignal(signal, readStream);
      }
      readStream.on('data', (chunk: Buffer) => {
        chunks.push(chunk);
      });
      readStream.on('end', () => {
        resolve(Buffer.concat(chunks));
      });
    });
  });
};

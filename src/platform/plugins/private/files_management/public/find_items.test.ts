/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { FileJSON, FileKindBrowser } from '@kbn/files-plugin/common';
import { createMockFilesClient } from '@kbn/files-plugin/public/mocks';
import { createFindItems } from './find_items';

const createFile = (overrides: Partial<FileJSON> = {}): FileJSON => ({
  id: 'file-1',
  name: 'report',
  extension: 'png',
  mimeType: 'image/png',
  size: 1024,
  created: '2026-01-01T00:00:00.000Z',
  updated: '2026-01-02T00:00:00.000Z',
  fileKind: 'kind-a',
  status: 'READY',
  meta: {},
  alt: undefined,
  ...overrides,
});

const createDeps = (files: FileJSON[], kinds: FileKindBrowser[] = []) => {
  const filesClient = createMockFilesClient();
  filesClient.find.mockResolvedValue({ files, total: files.length });

  return {
    deps: {
      filesClient,
      getAllFindKindDefinitions: jest.fn().mockReturnValue(kinds),
    },
    find: filesClient.find,
  };
};

describe('createFindItems', () => {
  describe('search query', () => {
    it('wraps a bare term in wildcards so it matches anywhere in the name', async () => {
      const { deps, find } = createDeps([]);

      await createFindItems(deps)('report');

      expect(find).toHaveBeenCalledWith(expect.objectContaining({ name: '*report*' }));
    });

    it('leaves a term that already has a wildcard untouched', async () => {
      const { deps, find } = createDeps([]);

      await createFindItems(deps)('report*');

      expect(find).toHaveBeenCalledWith(expect.objectContaining({ name: 'report*' }));
    });

    it('searches without a name filter when the query is empty', async () => {
      const { deps, find } = createDeps([]);

      await createFindItems(deps)('');

      expect(find).toHaveBeenCalledWith(expect.objectContaining({ name: undefined }));
    });
  });

  describe('fetch size', () => {
    it('fetches as many files as the listing limit allows', async () => {
      const { deps, find } = createDeps([]);

      await createFindItems(deps)('', { listingLimit: 250 });

      expect(find).toHaveBeenCalledWith(expect.objectContaining({ perPage: 250 }));
    });

    it('leaves the page size to the files API when no limit is given', async () => {
      const { deps, find } = createDeps([]);

      await createFindItems(deps)('');

      expect(find).toHaveBeenCalledWith(expect.objectContaining({ perPage: undefined }));
    });
  });

  describe('excluded file kinds', () => {
    it('excludes only the kinds that opt out of the management list', async () => {
      const { deps, find } = createDeps(
        [],
        [
          { id: 'hidden', managementUiActions: { list: { enabled: false } } },
          { id: 'listed', managementUiActions: { list: { enabled: true } } },
          { id: 'unconfigured' },
        ]
      );

      await createFindItems(deps)('');

      expect(find).toHaveBeenCalledWith(expect.objectContaining({ kindToExclude: ['hidden'] }));
    });
  });

  describe('item mapping', () => {
    it('keeps the original file intact for the flyout', async () => {
      const file = createFile();
      const { deps } = createDeps([file]);

      const { hits } = await createFindItems(deps)('');

      expect(hits[0].attributes.file).toBe(file);
    });

    it('titles the item with the file name and extension', async () => {
      const { deps } = createDeps([createFile({ name: 'report', extension: 'png' })]);

      const { hits } = await createFindItems(deps)('');

      expect(hits[0].attributes.title).toBe('report.png');
    });

    it('titles the item with the name alone when the file has no extension', async () => {
      const { deps } = createDeps([createFile({ name: 'report', extension: undefined })]);

      const { hits } = await createFindItems(deps)('');

      expect(hits[0].attributes.title).toBe('report');
    });

    it('exposes the size at the top of `attributes` so the Size column can sort on it', async () => {
      const { deps } = createDeps([createFile({ size: 2048 })]);

      const { hits } = await createFindItems(deps)('');

      expect(hits[0].attributes.size).toBe(2048);
    });

    it('maps the identity and update time the content list sorts and links by', async () => {
      const { deps } = createDeps([
        createFile({ id: 'file-7', updated: '2026-03-04T00:00:00.000Z' }),
      ]);

      const { hits } = await createFindItems(deps)('');

      expect(hits[0]).toMatchObject({
        id: 'file-7',
        updatedAt: '2026-03-04T00:00:00.000Z',
        type: 'file',
        references: [],
      });
    });

    it('reports the total the server returns', async () => {
      const { deps, find } = createDeps([]);
      find.mockResolvedValue({ files: [createFile()], total: 42 });

      const { total } = await createFindItems(deps)('');

      expect(total).toBe(42);
    });
  });
});

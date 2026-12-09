/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { coreMock } from '@kbn/core/public/mocks';
import type { ContentClient } from '@kbn/content-management-plugin/public';
import { contentManagementMock } from '@kbn/content-management-plugin/public/mocks';
import type { GraphWorkspaceSavedObject } from '../types';
import { findSavedWorkspace, saveSavedWorkspace } from './saved_workspace_utils';

const core = coreMock.createStart();

describe('saved_workspace_utils', () => {
  describe('findSavedWorkspace', () => {
    it.each([
      { description: 'forwards the supplied limit', size: 30, expectedLimit: 30 },
      { description: 'uses the default limit when omitted', size: undefined, expectedLimit: 100 },
    ])('$description', async ({ size, expectedLimit }) => {
      const { client: contentClient } = contentManagementMock.createStartContract();
      jest.mocked(contentClient.search).mockResolvedValue({ hits: [], pagination: { total: 0 } });

      await findSavedWorkspace({ contentClient, basePath: core.http.basePath }, 'workspace', size);

      expect(contentClient.search).toHaveBeenCalledWith({
        contentTypeId: 'graph',
        query: { text: 'workspace*', limit: expectedLimit },
      });
    });
  });

  describe('saveSavedWorkspace', () => {
    it('should delete the savedWorkspace id and set isSaving to true immediately when copyOnSave is true', async () => {
      const savedWorkspace = {
        id: '123',
        title: 'my workspace',
        lastSavedTitle: 'my workspace',
        migrationVersion: {},
        wsState: '{ "indexPattern": "my-index-pattern" }',
        getEsType: () => 'graph-workspace',
        copyOnSave: true,
        isSaving: false,
      } as GraphWorkspaceSavedObject;
      const promise = saveSavedWorkspace(
        savedWorkspace,
        {},
        {
          ...core,
          contentClient: {
            create: jest.fn().mockReturnValue(Promise.resolve({ item: { id: '456' } })),
          } as unknown as ContentClient,
        }
      );
      expect(savedWorkspace.id).toBe(undefined);
      expect(savedWorkspace.isSaving).toBe(true);
      const id = await promise;
      expect(id).toBe('456');
      expect(savedWorkspace.id).toBe('456');
      expect(savedWorkspace.isSaving).toBe(false);
    });
  });
});

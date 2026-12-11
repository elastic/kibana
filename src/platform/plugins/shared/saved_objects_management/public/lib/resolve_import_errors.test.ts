/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObjectsImportUnknownError } from '@kbn/core/public';
import { httpServiceMock } from '@kbn/core/public/mocks';
import { resolveImportErrors } from './resolve_import_errors';

function getFormData(form: Map<string, any>) {
  const formData: Record<string, any> = {};
  for (const [key, val] of form.entries()) {
    if (key === 'retries') {
      formData[key] = JSON.parse(val);
      continue;
    }
    formData[key] = val;
  }
  return formData;
}

describe('resolveImportErrors', () => {
  const getConflictResolutions = jest.fn();
  let httpMock: ReturnType<typeof httpServiceMock.createSetupContract>;

  beforeEach(() => {
    httpMock = httpServiceMock.createSetupContract();
    jest.resetAllMocks();
  });

  const extractBodyFromCall = (index: number): Map<string, any> => {
    return (httpMock.post.mock.calls[index] as any)[1].body;
  };

  test('works with empty import failures', async () => {
    const result = await resolveImportErrors({
      http: httpMock,
      getConflictResolutions,
      state: { importCount: 0, importMode: { createNewCopies: false, overwrite: false } },
    });
    expect(result).toMatchInlineSnapshot(`
      Object {
        "failedImports": Array [],
        "importCount": 0,
        "status": "success",
        "successfulImports": Array [],
      }
    `);
  });

  test(`doesn't retry if only unknown failures are passed in`, async () => {
    const result = await resolveImportErrors({
      http: httpMock,
      getConflictResolutions,
      state: {
        importCount: 0,
        failedImports: [
          {
            obj: {
              type: 'a',
              id: '1',
              meta: {},
            },
            error: { type: 'unknown' } as SavedObjectsImportUnknownError,
          },
        ],
        importMode: { createNewCopies: false, overwrite: false },
      },
    });
    expect(httpMock.post).not.toHaveBeenCalled();
    expect(result).toMatchInlineSnapshot(`
      Object {
        "failedImports": Array [
          Object {
            "error": Object {
              "type": "unknown",
            },
            "obj": Object {
              "id": "1",
              "meta": Object {},
              "type": "a",
            },
          },
        ],
        "importCount": 0,
        "status": "success",
        "successfulImports": Array [],
      }
    `);
  });

  test('resolves conflicts', async () => {
    httpMock.post.mockResolvedValueOnce({
      success: true,
      successCount: 2,
      successResults: [
        { type: 'a', id: '1' },
        { type: 'a', id: '2', destinationId: 'x' },
      ],
    });
    getConflictResolutions.mockReturnValueOnce({
      'a:1': { retry: true, options: { overwrite: true } },
      'a:2': { retry: true, options: { overwrite: true, destinationId: 'x' } },
      'a:3': { retry: false },
    });
    const result = await resolveImportErrors({
      http: httpMock,
      getConflictResolutions,
      state: {
        importCount: 0,
        failedImports: [
          { obj: { type: 'a', id: '1', meta: {} }, error: { type: 'conflict' } },
          {
            obj: { type: 'a', id: '2', meta: {} },
            error: { type: 'conflict', destinationId: 'x' },
          },
          { obj: { type: 'a', id: '3', meta: {} }, error: { type: 'conflict' } },
        ],
        importMode: { createNewCopies: false, overwrite: false },
      },
    });
    expect(result).toMatchInlineSnapshot(`
      Object {
        "failedImports": Array [],
        "importCount": 2,
        "status": "success",
        "successfulImports": Array [
          Object {
            "id": "1",
            "type": "a",
          },
          Object {
            "destinationId": "x",
            "id": "2",
            "type": "a",
          },
        ],
      }
    `);

    const formData = getFormData(extractBodyFromCall(0));
    expect(formData).toMatchInlineSnapshot(`
      Object {
        "file": "undefined",
        "retries": Array [
          Object {
            "id": "1",
            "overwrite": true,
            "type": "a",
          },
          Object {
            "destinationId": "x",
            "id": "2",
            "overwrite": true,
            "type": "a",
          },
        ],
      }
    `);
  });

  test(`doesn't resolve missing references if newIndexPatternId isn't defined`, async () => {
    getConflictResolutions.mockResolvedValueOnce({});
    const result = await resolveImportErrors({
      http: httpMock,
      getConflictResolutions,
      state: {
        importCount: 0,
        unmatchedReferences: [
          { existingIndexPatternId: '2', newIndexPatternId: undefined, list: [] },
        ],
        failedImports: [
          {
            obj: {
              type: 'a',
              id: '1',
              meta: {},
            },
            error: {
              type: 'missing_references',
              references: [{ type: 'index-pattern', id: '2' }],
            },
          },
        ],
        importMode: { createNewCopies: false, overwrite: false },
      },
    });
    expect(result).toMatchInlineSnapshot(`
      Object {
        "failedImports": Array [],
        "importCount": 0,
        "status": "success",
        "successfulImports": Array [],
      }
    `);
  });

  test('handles missing references then conflicts on the same errored objects', async () => {
    httpMock.post.mockResolvedValueOnce({
      success: false,
      successCount: 0,
      errors: [{ type: 'a', id: '1', error: { type: 'conflict' } }],
    });
    httpMock.post.mockResolvedValueOnce({
      success: true,
      successCount: 1,
      successResults: [{ type: 'a', id: '1' }],
    });
    getConflictResolutions.mockResolvedValueOnce({});
    getConflictResolutions.mockResolvedValueOnce({
      'a:1': { retry: true, options: { overwrite: true } },
    });
    const result = await resolveImportErrors({
      http: httpMock,
      getConflictResolutions,
      state: {
        importCount: 0,
        unmatchedReferences: [{ existingIndexPatternId: '2', newIndexPatternId: '3', list: [] }],
        failedImports: [
          {
            obj: { type: 'a', id: '1', meta: {} },
            error: { type: 'missing_references', references: [{ type: 'index-pattern', id: '2' }] },
          },
        ],
        importMode: { createNewCopies: false, overwrite: false },
      },
    });
    expect(result).toMatchInlineSnapshot(`
      Object {
        "failedImports": Array [],
        "importCount": 1,
        "status": "success",
        "successfulImports": Array [
          Object {
            "id": "1",
            "type": "a",
          },
        ],
      }
    `);
    const formData1 = getFormData(extractBodyFromCall(0));
    expect(formData1).toMatchInlineSnapshot(`
      Object {
        "file": "undefined",
        "retries": Array [
          Object {
            "id": "1",
            "replaceReferences": Array [
              Object {
                "from": "2",
                "to": "3",
                "type": "index-pattern",
              },
            ],
            "type": "a",
          },
        ],
      }
    `);
    const formData2 = getFormData(extractBodyFromCall(1));
    expect(formData2).toMatchInlineSnapshot(`
      Object {
        "file": "undefined",
        "retries": Array [
          Object {
            "id": "1",
            "overwrite": true,
            "replaceReferences": Array [
              Object {
                "from": "2",
                "to": "3",
                "type": "index-pattern",
              },
            ],
            "type": "a",
          },
        ],
      }
    `);
  });

  describe('with "Automatically overwrite conflicts"', () => {
    const getSkippedOverwrites = jest.fn();
    const overwriteAllState = {
      importCount: 0,
      failedImports: [
        { obj: { type: 'a', id: '1', meta: {} }, error: { type: 'conflict' as const } },
        {
          obj: { type: 'a', id: '2', meta: {} },
          error: { type: 'conflict' as const, destinationId: 'x' },
        },
      ],
      importMode: { createNewCopies: false, overwrite: true },
    };

    beforeEach(() => {
      getConflictResolutions.mockResolvedValue({});
    });

    test('overwrites all conflicts when none are skipped', async () => {
      getSkippedOverwrites.mockResolvedValueOnce(new Set());
      httpMock.post.mockResolvedValueOnce({ success: true, successCount: 2 });

      await resolveImportErrors({
        http: httpMock,
        getConflictResolutions,
        getSkippedOverwrites,
        state: overwriteAllState,
      });

      expect(getSkippedOverwrites).toHaveBeenCalledTimes(1);
      expect(getSkippedOverwrites).toHaveBeenCalledWith(overwriteAllState.failedImports);
      expect(getFormData(extractBodyFromCall(0)).retries).toEqual([
        { type: 'a', id: '1', overwrite: true },
        { type: 'a', id: '2', overwrite: true, destinationId: 'x' },
      ]);
    });

    test('does not retry the conflicts that are skipped', async () => {
      getSkippedOverwrites.mockResolvedValueOnce(new Set(['a:2']));
      httpMock.post.mockResolvedValueOnce({ success: true, successCount: 1 });

      const result = await resolveImportErrors({
        http: httpMock,
        getConflictResolutions,
        getSkippedOverwrites,
        state: overwriteAllState,
      });

      expect(getFormData(extractBodyFromCall(0)).retries).toEqual([
        { type: 'a', id: '1', overwrite: true },
      ]);
      expect(result.failedImports).toEqual([]);
    });

    test('does not call the API when every conflict is skipped', async () => {
      getSkippedOverwrites.mockResolvedValueOnce(new Set(['a:1', 'a:2']));

      const result = await resolveImportErrors({
        http: httpMock,
        getConflictResolutions,
        getSkippedOverwrites,
        state: overwriteAllState,
      });

      expect(httpMock.post).not.toHaveBeenCalled();
      expect(result.failedImports).toEqual([]);
    });

    test('overwrites all conflicts when getSkippedOverwrites is not provided', async () => {
      httpMock.post.mockResolvedValueOnce({ success: true, successCount: 2 });

      await resolveImportErrors({
        http: httpMock,
        getConflictResolutions,
        state: overwriteAllState,
      });

      expect(getFormData(extractBodyFromCall(0)).retries).toEqual([
        { type: 'a', id: '1', overwrite: true },
        { type: 'a', id: '2', overwrite: true, destinationId: 'x' },
      ]);
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { httpServiceMock } from '@kbn/core/public/mocks';
import { getSharedConflicts } from './get_shared_conflicts';
import type { FailedImportConflict } from './resolve_import_errors';

const conflict = (type: string, id: string, destinationId?: string): FailedImportConflict => ({
  obj: { type, id, meta: { title: id } },
  error: { type: 'conflict', ...(destinationId && { destinationId }) },
});

const savedObject = (type: string, id: string, namespaces?: string[]) => ({
  type,
  id,
  meta: {},
  attributes: {},
  references: [],
  ...(namespaces && { namespaces }),
});

describe('getSharedConflicts', () => {
  let http: ReturnType<typeof httpServiceMock.createStartContract>;

  beforeEach(() => {
    http = httpServiceMock.createStartContract();
  });

  it('does not call the API when there are no conflicts', async () => {
    expect(await getSharedConflicts(http, [])).toEqual([]);
    expect(http.post).not.toHaveBeenCalled();
  });

  it('returns conflicts whose existing object is in more than one space or in all spaces', async () => {
    const single = conflict('index-pattern', 'single');
    const multi = conflict('index-pattern', 'multi');
    const allSpaces = conflict('index-pattern', 'all');
    const hiddenSpace = conflict('index-pattern', 'hidden');
    http.post.mockResolvedValue([
      savedObject('index-pattern', 'single', ['default']),
      savedObject('index-pattern', 'multi', ['default', 'team-b']),
      savedObject('index-pattern', 'all', ['*']),
      savedObject('index-pattern', 'hidden', ['default', '?']),
    ]);

    expect(await getSharedConflicts(http, [single, multi, allSpaces, hiddenSpace])).toEqual([
      multi,
      allSpaces,
      hiddenSpace,
    ]);
  });

  it('looks up the destination ID of a conflict', async () => {
    const inexactMatch = conflict('index-pattern', 'imported-id', 'existing-id');
    http.post.mockResolvedValue([savedObject('index-pattern', 'existing-id', ['a', 'b'])]);

    expect(await getSharedConflicts(http, [inexactMatch])).toEqual([inexactMatch]);
    expect(http.post).toHaveBeenCalledWith('/api/kibana/management/saved_objects/_bulk_get', {
      body: JSON.stringify([{ type: 'index-pattern', id: 'existing-id' }]),
    });
  });

  it('ignores objects that could not be fetched', async () => {
    http.post.mockResolvedValue([
      {
        ...savedObject('index-pattern', 'missing', ['a', 'b']),
        error: { statusCode: 404, error: 'Not Found', message: 'Not found' },
      },
    ]);

    expect(await getSharedConflicts(http, [conflict('index-pattern', 'missing')])).toEqual([]);
  });

  it('returns no conflicts when the lookup fails', async () => {
    http.post.mockRejectedValue(new Error('Request failed'));

    expect(await getSharedConflicts(http, [conflict('index-pattern', 'multi')])).toEqual([]);
  });
});

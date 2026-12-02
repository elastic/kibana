/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SavedObject, SavedObjectsExportTransformContext } from '@kbn/core/server';
import { getSavedSearchObjectType } from './search';

describe('getSavedSearchObjectType', () => {
  describe('management.onExport', () => {
    it('drops historySequence and keeps the other attributes and references', async () => {
      const { onExport } = getSavedSearchObjectType(() => ({})).management ?? {};
      const objects = [
        {
          id: 'some-id',
          type: 'search',
          attributes: { title: 'Some Title', historySequence: 13 },
          references: [{ id: 'dv', name: 'ref', type: 'index-pattern' }],
        },
      ] as SavedObject[];

      const exported = await onExport?.({} as SavedObjectsExportTransformContext, objects);

      expect(exported).toEqual([
        {
          id: 'some-id',
          type: 'search',
          attributes: { title: 'Some Title' },
          references: [{ id: 'dv', name: 'ref', type: 'index-pattern' }],
        },
      ]);
    });
  });
});

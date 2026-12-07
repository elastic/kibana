/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { toTableListViewSavedObject } from './to_table_list_view_saved_object';

describe('toTableListViewSavedObject', () => {
  it('keeps the legacy flag of a list item', () => {
    const listItem = {
      id: 'legacy-1',
      title: 'Legacy chart',
      savedObjectType: 'visualization',
      typeTitle: 'Vega',
      isLegacy: true,
    };

    expect(toTableListViewSavedObject(listItem)).toEqual(
      expect.objectContaining({ id: 'legacy-1', isLegacy: true })
    );
  });
});

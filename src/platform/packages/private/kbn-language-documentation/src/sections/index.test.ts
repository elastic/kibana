/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { getESQLDocsSections } from '.';

describe('getESQLDocsSections', () => {
  it('lists the introduction, then every generated group', async () => {
    const { initialSection, ...generatedGroups } = await import('./esql_documentation_sections');
    const { groups } = await getESQLDocsSections();

    expect(groups[0].items).toEqual([]);
    expect(groups.slice(1)).toEqual(expect.arrayContaining(Object.values(generatedGroups)));
    expect(groups).toHaveLength(Object.values(generatedGroups).length + 1);
  });
});

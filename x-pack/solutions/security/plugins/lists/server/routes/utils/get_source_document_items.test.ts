/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { getSourceDocumentItems } from './get_source_document_items';

describe('getSourceDocumentItems', () => {
  it('keeps the items that apply to the source documents', () => {
    const items = [
      { applies_to: 'source_documents' as const, item_id: 'source' },
      { item_id: 'default' },
      { applies_to: null, item_id: 'null' },
    ];

    expect(getSourceDocumentItems(items)).toEqual(items);
  });

  it('drops the items that apply to the ES|QL output columns', () => {
    const items = [
      { applies_to: 'source_documents' as const, item_id: 'source' },
      { applies_to: 'esql_output_columns' as const, item_id: 'column' },
      { item_id: 'default' },
    ];

    expect(getSourceDocumentItems(items).map(({ item_id: itemId }) => itemId)).toEqual([
      'source',
      'default',
    ]);
  });

  it('returns an empty array when every item applies to the ES|QL output columns', () => {
    expect(
      getSourceDocumentItems([{ applies_to: 'esql_output_columns' as const, item_id: 'column' }])
    ).toEqual([]);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  getErrorMessage,
  getHitSnippet,
  getSearchOptions,
  getSearchRequestBody,
} from './search_utils';

const copyFromPipeline = (field: string, copyFrom: string) => ({
  processors: [{ set: { field, copy_from: copyFrom } }],
});

describe('getSearchOptions', () => {
  it('lists the fields each search type can use, including nested fields', () => {
    expect(
      getSearchOptions(
        {
          properties: {
            summary: { type: 'text' },
            id: { type: 'keyword' },
            attachment: { properties: { content: { type: 'text' } } },
            content: { type: 'semantic_text' },
            bytes: { type: 'long' },
            '@timestamp': { type: 'date' },
          },
        },
        [copyFromPipeline('content', 'attachment.content')]
      )
    ).toEqual([
      { type: 'fullText', fields: ['summary', 'attachment.content'], sourceFields: {} },
      { type: 'semantic', fields: ['content'], sourceFields: { content: 'attachment.content' } },
      {
        type: 'hybrid',
        fields: ['content'],
        sourceFields: { content: 'attachment.content' },
      },
      { type: 'exactMatch', fields: ['id'], sourceFields: {} },
    ]);
  });

  it('offers the keyword multi-field of a text field for exact match, paired with its parent field', () => {
    expect(
      getSearchOptions(
        {
          properties: {
            description: { type: 'text', fields: { keyword: { type: 'keyword' } } },
          },
        },
        undefined
      )
    ).toEqual([
      { type: 'fullText', fields: ['description'], sourceFields: {} },
      {
        type: 'exactMatch',
        fields: ['description.keyword'],
        sourceFields: { 'description.keyword': 'description' },
      },
    ]);
  });

  it('pairs a semantic field with the text field that copies to it in the mappings', () => {
    const hybrid = getSearchOptions(
      {
        properties: {
          notes: { type: 'text', copy_to: 'notes_semantic' },
          notes_semantic: { type: 'semantic_text' },
        },
      },
      undefined
    ).find(({ type }) => type === 'hybrid');

    expect(hybrid).toEqual({
      type: 'hybrid',
      fields: ['notes_semantic'],
      sourceFields: { notes_semantic: 'notes' },
    });
  });

  it('keeps a keyword source field for semantic search but leaves out hybrid search', () => {
    const options = getSearchOptions(
      {
        properties: {
          summary: { type: 'text' },
          name: { type: 'keyword' },
          name_semantic: { type: 'semantic_text' },
        },
      },
      [copyFromPipeline('name_semantic', 'name')]
    );

    expect(options.map(({ type }) => type)).toEqual(['fullText', 'semantic', 'exactMatch']);
    expect(options[1]).toEqual({
      type: 'semantic',
      fields: ['name_semantic'],
      sourceFields: { name_semantic: 'name' },
    });
  });

  it('leaves out hybrid search when the source of the semantic field is unknown', () => {
    expect(
      getSearchOptions(
        { properties: { summary: { type: 'text' }, content: { type: 'semantic_text' } } },
        undefined
      ).map(({ type }) => type)
    ).toEqual(['fullText', 'semantic']);
  });

  it('offers nothing without mappings', () => {
    expect(getSearchOptions(undefined, undefined)).toEqual([]);
  });
});

describe('getSearchRequestBody', () => {
  it('builds the query for each search type', () => {
    expect(
      getSearchRequestBody(
        { type: 'fullText', fields: ['message'], sourceFields: {} },
        'message',
        'timeout'
      )
    ).toEqual({ query: { match: { message: 'timeout' } }, size: 3 });
    expect(
      getSearchRequestBody(
        { type: 'semantic', fields: ['content'], sourceFields: {} },
        'content',
        'hiking'
      )
    ).toEqual({ query: { semantic: { field: 'content', query: 'hiking' } }, size: 3 });
    expect(
      getSearchRequestBody(
        { type: 'exactMatch', fields: ['host'], sourceFields: {} },
        'host',
        'web-01'
      )
    ).toEqual({ query: { term: { host: 'web-01' } }, size: 3 });
  });

  it('searches the text and semantic fields together with a linear retriever for hybrid search', () => {
    expect(
      getSearchRequestBody(
        {
          type: 'hybrid',
          fields: ['content'],
          sourceFields: { content: 'attachment.content' },
        },
        'content',
        'hiking'
      )
    ).toEqual({
      retriever: {
        linear: {
          query: 'hiking',
          fields: ['attachment.content', 'content'],
          normalizer: 'minmax',
        },
      },
      size: 3,
    });
  });
});

describe('getHitSnippet', () => {
  const hit = { _index: 'notes', _source: { notes: 'Original text', summary: 'Summary text' } };

  it("uses the searched field's value when the hit has it", () => {
    expect(getHitSnippet(hit, 'summary', 'notes')).toBe('Summary text');
  });

  it('uses the source field when the searched field was filled by copy_to', () => {
    expect(getHitSnippet(hit, 'notes_semantic', 'notes')).toBe('Original text');
  });

  it('is empty when the hit has neither field', () => {
    expect(getHitSnippet(hit, 'notes_semantic')).toBe('');
  });
});

describe('getErrorMessage', () => {
  it('prefers the message Elasticsearch puts in the error body', () => {
    const error = Object.assign(new Error('Bad Request'), {
      body: { message: 'index_not_found_exception' },
    });

    expect(getErrorMessage(error)).toBe('index_not_found_exception');
  });

  it("falls back to the error's own message", () => {
    expect(getErrorMessage(new Error('Network error'))).toBe('Network error');
  });

  it('turns a thrown value that is not an error into text', () => {
    expect(getErrorMessage('aborted')).toBe('aborted');
  });
});

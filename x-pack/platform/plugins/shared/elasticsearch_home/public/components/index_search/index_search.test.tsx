/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { estypes } from '@elastic/elasticsearch';
import { dataPluginMock } from '@kbn/data-plugin/public/mocks';
import type { FileUploadResults } from '@kbn/file-upload-common';
import { CodeLanguageProvider } from '../../code_language_context';
import { renderWithHomeContext } from '../../test_utils';
import { IndexSearch } from './index_search';

jest.mock('../../hooks/use_elasticsearch_url', () => ({
  useElasticsearchUrl: () => ({ url: 'https://my-project.es.example.com', isLoading: false }),
}));

const uploadResults: FileUploadResults = {
  index: 'national-parks',
  files: [
    { fileName: 'parks.ndjson', docCount: 3, fileFormat: 'ndjson', documentType: 'json' },
    { fileName: 'more_parks.ndjson', docCount: 2, fileFormat: 'ndjson', documentType: 'json' },
  ],
  mappings: {
    properties: {
      name: { type: 'keyword' },
      content: { type: 'text' },
      summary: { type: 'text' },
    },
  },
};

const searchResponse = {
  took: 12,
  timed_out: false,
  _shards: { total: 1, successful: 1, skipped: 0, failed: 0 },
  hits: {
    total: { value: 2, relation: 'eq' },
    max_score: 1.5,
    hits: [
      {
        _index: 'national-parks',
        _id: 'yellowstone',
        _score: 1.5,
        _source: { name: 'Yellowstone', content: 'Famous for the geysers.' },
      },
      {
        _index: 'national-parks',
        _id: 'doc-2',
        _score: 0.75,
        _source: { content: 'Known for its mountains.' },
      },
    ],
  },
} as estypes.SearchResponse;

const data = dataPluginMock.createStartContract();
const { dsl } = data.search as jest.Mocked<typeof data.search>;

const renderSearch = ({ index, mappings, pipelines }: FileUploadResults = uploadResults) =>
  renderWithHomeContext(
    <CodeLanguageProvider>
      <IndexSearch
        index={index}
        mappings={mappings}
        pipelines={pipelines}
        testSubjPrefix="elasticsearchHomeUploadFileSearch"
        telemetryPrefix="uploadFile-search"
      />
    </CodeLanguageProvider>,
    { services: { data } }
  );

describe('IndexSearch', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
  });

  it('shows the search as client code in the picked language', async () => {
    renderSearch();

    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), 'geysers');
    expect(screen.queryByTestId('elasticsearchHomeUploadFileSearchLanguagePicker')).toBeNull();
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchCodeViewButton'));

    const codeExample = screen.getByTestId('elasticsearchHomeUploadFileSearchCodeExample');
    expect(codeExample).toHaveTextContent('"https://my-project.es.example.com"');
    expect(codeExample).toHaveTextContent('index="national-parks"');
    expect(codeExample).toHaveTextContent('"content": "geysers"');

    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchLanguagePicker'));
    await userEvent.click(
      screen.getByTestId('elasticsearchHomeUploadFileSearchLanguageOption-curl')
    );

    expect(codeExample).toHaveTextContent(
      'curl -X POST "https://my-project.es.example.com/national-parks/_search?pretty"'
    );
    expect(codeExample).toHaveTextContent('"content": "geysers"');
  });

  it('keeps the match query in the API example in sync with the search field', async () => {
    renderSearch();

    const apiExample = screen.getByTestId('elasticsearchHomeUploadFileSearchApiExample');
    expect(apiExample).toHaveTextContent('POST /national-parks/_search');
    expect(apiExample).toHaveTextContent('"content": ""');
    expect(apiExample).not.toHaveTextContent('"size"');

    await userEvent.type(
      screen.getByTestId('elasticsearchHomeUploadFileSearchInput'),
      'best park for hiking'
    );
    expect(apiExample).toHaveTextContent('"content": "best park for hiking"');

    await userEvent.selectOptions(
      screen.getByTestId('elasticsearchHomeUploadFileSearchField'),
      'summary'
    );
    expect(apiExample).toHaveTextContent('"summary": "best park for hiking"');
  });

  it('keeps the code view when switching search types', async () => {
    renderSearch();

    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchCodeViewButton'));
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchTab-exactMatch'));

    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchCodeExample')).toHaveTextContent(
      'query={"term": {"name": ""}}'
    );
    expect(screen.queryByTestId('elasticsearchHomeUploadFileSearchApiExample')).toBeNull();
  });

  it('runs the match query and lists the ranked results', async () => {
    const allDocuments = { ...searchResponse, hits: { total: 5, hits: [] } };
    dsl.mockImplementation(async ({ trackTotalHits }) => ({
      rawResponse: trackTotalHits ? allDocuments : searchResponse,
    }));
    renderSearch();

    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), 'geysers');
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchButton'));

    expect(dsl).toHaveBeenCalledWith(
      { index: 'national-parks', query: { match: { content: 'geysers' } }, size: 3 },
      { abortSignal: expect.any(AbortSignal) }
    );
    expect(dsl).toHaveBeenCalledWith(
      { index: 'national-parks', size: 0, trackTotalHits: true },
      { abortSignal: expect.any(AbortSignal) }
    );
    expect(await screen.findByTestId('elasticsearchHomeUploadFileSearchResults')).toHaveTextContent(
      '5 documents searched · Top 2 by _score · 12 ms'
    );

    const hits = screen.getAllByTestId('elasticsearchHomeUploadFileSearchHit');
    expect(hits).toHaveLength(2);
    expect(hits[0]).toHaveTextContent('Yellowstone');
    expect(hits[0]).toHaveTextContent('Famous for the geysers.');
    expect(hits[0]).toHaveTextContent('1.50');
    expect(hits[1]).toHaveTextContent('doc-2');
    expect(hits[1]).toHaveTextContent('Known for its mountains.');
  });

  it('disables the search until there is query text', async () => {
    renderSearch();

    const searchButton = screen.getByTestId('elasticsearchHomeUploadFileSearchButton');
    expect(searchButton).toBeDisabled();

    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), '   ');
    expect(searchButton).toBeDisabled();

    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), '{enter}');
    expect(dsl).not.toHaveBeenCalled();

    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), 'geysers');
    expect(searchButton).toBeEnabled();
  });

  it('shows the raw JSON response', async () => {
    dsl.mockResolvedValue({ rawResponse: searchResponse });
    renderSearch();

    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), 'geysers');
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchButton'));
    await userEvent.click(
      await screen.findByTestId('elasticsearchHomeUploadFileSearchJsonViewButton')
    );

    const jsonResponse = screen.getByTestId('elasticsearchHomeUploadFileSearchJsonResponse');
    expect(jsonResponse).toHaveTextContent('"took": 12');
    expect(jsonResponse).toHaveTextContent('"_id": "yellowstone"');
    expect(screen.queryByTestId('elasticsearchHomeUploadFileSearchHit')).toBeNull();
  });

  it('shows the search error', async () => {
    dsl.mockRejectedValue(new Error('index_not_found_exception'));
    renderSearch();

    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), 'geysers');
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchButton'));

    await waitFor(() =>
      expect(screen.getByTestId('elasticsearchHomeUploadFileSearchError')).toHaveTextContent(
        'index_not_found_exception'
      )
    );
    expect(screen.queryByTestId('elasticsearchHomeUploadFileSearchResults')).toBeNull();
  });

  it('explains when the index has no fields to search', () => {
    renderSearch({ ...uploadResults, mappings: { properties: { created: { type: 'date' } } } });

    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchNoFields')).toBeInTheDocument();
    expect(screen.queryByTestId('elasticsearchHomeUploadFileSearchInput')).toBeNull();
  });

  it('keeps the query text when switching tabs and runs the selected search type', async () => {
    dsl.mockResolvedValue({ rawResponse: searchResponse });
    renderSearch();

    await userEvent.type(
      screen.getByTestId('elasticsearchHomeUploadFileSearchInput'),
      'Yellowstone'
    );
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchTab-exactMatch'));

    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchInput')).toHaveValue('Yellowstone');
    expect(screen.getByTestId('elasticsearchHomeUploadFileSearchApiExample')).toHaveTextContent(
      '"term": { "name": "Yellowstone" }'
    );

    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchButton'));

    expect(dsl).toHaveBeenCalledWith(
      { index: 'national-parks', query: { term: { name: 'Yellowstone' } }, size: 3 },
      { abortSignal: expect.any(AbortSignal) }
    );
  });

  it('shows the parent field text for a keyword multi-field, which hits do not return', async () => {
    dsl.mockResolvedValue({
      rawResponse: {
        ...searchResponse,
        hits: {
          ...searchResponse.hits,
          hits: [{ _index: 'national-parks', _id: 'doc-1', _source: { state: 'Wyoming' } }],
        },
      },
    });
    renderSearch({
      ...uploadResults,
      mappings: {
        properties: { state: { type: 'text', fields: { keyword: { type: 'keyword' } } } },
      },
    });

    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchTab-exactMatch'));
    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), 'Wyoming');
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchButton'));

    expect(await screen.findByTestId('elasticsearchHomeUploadFileSearchHit')).toHaveTextContent(
      'Wyoming'
    );
  });

  it('shows the source text for a semantic field that copy_to fills, which hits do not return', async () => {
    dsl.mockResolvedValue({
      rawResponse: {
        ...searchResponse,
        hits: {
          ...searchResponse.hits,
          hits: [{ _index: 'national-parks', _id: 'doc-1', _source: { notes: 'Geysers erupt.' } }],
        },
      },
    });
    renderSearch({
      ...uploadResults,
      mappings: {
        properties: {
          notes: { type: 'text', copy_to: 'notes_semantic' },
          notes_semantic: { type: 'semantic_text' },
        },
      },
    });

    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchTab-semantic'));
    await userEvent.type(screen.getByTestId('elasticsearchHomeUploadFileSearchInput'), 'geysers');
    await userEvent.click(screen.getByTestId('elasticsearchHomeUploadFileSearchButton'));

    expect(await screen.findByTestId('elasticsearchHomeUploadFileSearchHit')).toHaveTextContent(
      'Geysers erupt.'
    );
  });
});

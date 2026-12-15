/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SearchOption } from '../components/upload_file/search/search_utils';
import type { Language } from './languages';
import { LANGUAGES } from './languages';
import { getSearchCodeSnippet } from './search_code_snippets';

const elasticsearchUrl = 'https://my-project.es.example.com';
const index = 'product';

const fullTextOption: SearchOption = {
  type: 'fullText',
  fields: ['description'],
  sourceFields: {},
};

const searchCases: Array<{ option: SearchOption; field: string; fields: string[] }> = [
  { option: fullTextOption, field: 'description', fields: ['description'] },
  {
    option: { type: 'semantic', fields: ['description'], sourceFields: {} },
    field: 'description',
    fields: ['description'],
  },
  {
    option: { type: 'exactMatch', fields: ['description'], sourceFields: {} },
    field: 'description',
    fields: ['description'],
  },
  {
    option: {
      type: 'hybrid',
      fields: ['semantic_description'],
      sourceFields: { semantic_description: 'description' },
    },
    field: 'semantic_description',
    fields: ['description', 'semantic_description'],
  },
];

const getFullTextSnippet = (language: Language, queryText: string): string =>
  getSearchCodeSnippet(language, {
    elasticsearchUrl,
    index,
    option: fullTextOption,
    field: 'description',
    queryText,
  });

describe('getSearchCodeSnippet', () => {
  describe.each(LANGUAGES.map(({ id }) => id))('%s', (language) => {
    it.each(searchCases.map((searchCase) => [searchCase.option.type, searchCase] as const))(
      'includes the URL, index, fields, query text and size for %s search',
      (_type, { option, field, fields }) => {
        const snippet = getSearchCodeSnippet(language, {
          elasticsearchUrl,
          index,
          option,
          field,
          queryText: 'headphones',
        });

        expect(snippet).toContain(elasticsearchUrl);
        expect(snippet).toContain(index);
        fields.forEach((name) => expect(snippet).toContain(`"${name}"`));
        expect(snippet).toContain('"headphones"');
        expect(snippet).toMatch(/size[^\n]*3/i);
      }
    );
  });

  it.each(['python', 'javascript', 'java', 'go', 'rust', 'csharp'] as const)(
    'escapes quotes in the query text for %s',
    (language) => {
      expect(getFullTextSnippet(language, 'say "hi"')).toContain('"say \\"hi\\""');
    }
  );

  it('keeps an index name with quotes and shell characters intact in Ruby and cURL', () => {
    const params = {
      elasticsearchUrl,
      index: "o'brien$docs",
      option: fullTextOption,
      field: 'description',
      queryText: 'headphones',
    };

    expect(getSearchCodeSnippet('ruby', params)).toContain(`index: "o'brien$docs"`);
    expect(getSearchCodeSnippet('curl', params)).toContain(
      `"${elasticsearchUrl}/o'brien%24docs/_search?pretty"`
    );
  });

  it('escapes interpolation in Ruby strings', () => {
    expect(getFullTextSnippet('ruby', '#{x}')).toContain('"\\#{x}"');
  });

  it('escapes single quotes in the cURL request body', () => {
    expect(getFullTextSnippet('curl', "kids' headphones")).toContain(`"kids'\\'' headphones"`);
  });
});

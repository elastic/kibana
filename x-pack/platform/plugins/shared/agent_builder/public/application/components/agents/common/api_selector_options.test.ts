/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

jest.mock('@elastic/schemas/es/tools/manifest.js', () => ({
  esManifest: [
    { id: 'indices.create', description: 'Create an index.', destructive: false, readOnly: false },
    { id: 'indices.delete', description: 'Delete indices.', destructive: true, readOnly: false },
    {
      id: 'async-search.delete',
      description: 'Delete an async search.',
      destructive: true,
      readOnly: false,
    },
    {
      id: 'cat.indices',
      description: 'Get index information.',
      destructive: false,
      readOnly: true,
    },
    {
      id: 'bulk',
      description: 'Bulk index or delete documents.',
      destructive: true,
      readOnly: false,
    },
    { id: 'search', description: 'Run a search.', destructive: false, readOnly: true },
  ],
}));

jest.mock('@elastic/schemas/kibana/tools/manifest.js', () => ({
  kibanaManifest: [
    { id: 'cases.create', description: 'Create a case', destructive: false, readOnly: false },
    { id: 'cases.delete', description: 'Delete cases', destructive: true, readOnly: false },
    { id: 'cases.get', description: 'Get a case', destructive: false, readOnly: true },
  ],
}));

import { autoApprovedApiSelectorOptionsByTarget } from './api_selector_options';

describe('autoApprovedApiSelectorOptionsByTarget', () => {
  it('keeps only the write operations and the namespaces that hold them', () => {
    expect(
      autoApprovedApiSelectorOptionsByTarget.elasticsearch.map(({ selector }) => selector)
    ).toEqual([
      '*',
      'async-search.*',
      'indices.*',
      'indices.create',
      'indices.delete',
      'async-search.delete',
      'bulk',
    ]);
  });

  it('counts the write operations each wildcard covers', () => {
    expect(autoApprovedApiSelectorOptionsByTarget.elasticsearch.slice(0, 3)).toEqual([
      { kind: 'all', selector: '*', apiCount: 4 },
      { kind: 'namespace', selector: 'async-search.*', namespace: 'async-search', apiCount: 1 },
      { kind: 'namespace', selector: 'indices.*', namespace: 'indices', apiCount: 2 },
    ]);
  });

  it('describes each operation with its manifest summary', () => {
    expect(autoApprovedApiSelectorOptionsByTarget.kibana).toEqual([
      { kind: 'all', selector: '*', apiCount: 2 },
      { kind: 'namespace', selector: 'cases.*', namespace: 'cases', apiCount: 2 },
      { kind: 'api', selector: 'cases.create', description: 'Create a case' },
      { kind: 'api', selector: 'cases.delete', description: 'Delete cases' },
    ]);
  });
});

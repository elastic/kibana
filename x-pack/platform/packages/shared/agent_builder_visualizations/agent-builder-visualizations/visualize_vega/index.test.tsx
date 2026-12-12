/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { Filter, Query } from '@kbn/es-query';
import type { BehaviorSubject } from 'rxjs';
import { InlineVisualization } from '../inline_visualization';
import type { VisualizationServices } from '../services';

interface ParentApi {
  query$: BehaviorSubject<Query | undefined>;
  filters$: BehaviorSubject<Filter[] | undefined>;
  getSerializedStateForChild: () => { savedVis: { params: { spec: string } } };
}

let parentApi: ParentApi | undefined;

jest.mock('@kbn/embeddable-plugin/public', () => ({
  EmbeddableRenderer: ({ getParentApi }: { getParentApi: () => ParentApi }) => {
    parentApi = getParentApi();
    return null;
  },
}));

const services = {
  unifiedSearch: { ui: { SearchBar: () => null } },
} as unknown as VisualizationServices;

const spec = JSON.stringify({
  data: { url: { index: 'logs', '%context%': true, '%timefield%': '@timestamp' } },
  mark: 'bar',
});

describe('VisualizeVega', () => {
  it('gives a %context% spec the query and filters of the page it was copied from', async () => {
    render(
      <EuiProvider>
        <InlineVisualization
          services={services}
          renderer="vega"
          visualization={{ spec }}
          context={{
            query: { expression: 'status:error', language: 'kql' },
            filters: [
              { type: 'condition', condition: { field: 'host.name', operator: 'is', value: 'a' } },
            ],
          }}
        />
      </EuiProvider>
    );

    await waitFor(() => expect(parentApi).toBeDefined());
    expect(parentApi?.getSerializedStateForChild().savedVis.params.spec).toBe(spec);
    expect(parentApi?.query$.getValue()).toEqual({ query: 'status:error', language: 'kuery' });
    expect(parentApi?.filters$.getValue()).toEqual([
      expect.objectContaining({
        meta: expect.objectContaining({ key: 'host.name', params: { query: 'a' } }),
      }),
    ]);
  });
});

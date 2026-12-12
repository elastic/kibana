/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import type { Filter } from '@kbn/es-query';
import type { BehaviorSubject } from 'rxjs';
import type { VisualizationContext } from '@kbn/agent-builder-visualizations-common';
import { InlineVisualization } from '../inline_visualization';
import type { VisualizationServices } from '../services';

interface ParentApi {
  filters$: BehaviorSubject<Filter[] | undefined>;
}

const childMounts = jest.fn();
let parentApi: ParentApi | undefined;

jest.mock('@kbn/embeddable-plugin/public', () => {
  const { useState } = jest.requireActual('react');
  return {
    // Reads its parent once on mount, as the real renderer does.
    EmbeddableRenderer: ({ getParentApi }: { getParentApi: () => ParentApi }) => {
      useState(() => {
        parentApi = getParentApi();
        childMounts();
      });
      return null;
    },
  };
});

const services = {
  unifiedSearch: { ui: { SearchBar: () => null } },
} as unknown as VisualizationServices;

const visualization = { type: 'map', config: { attributes: {} } };

const renderPreview = (context: VisualizationContext) => (
  <EuiProvider>
    <InlineVisualization
      services={services}
      renderer="embeddable"
      visualization={visualization}
      context={context}
    />
  </EuiProvider>
);

describe('EmbeddablePreview', () => {
  it('publishes cleared filters to the mounted panel', async () => {
    const { rerender } = render(
      renderPreview({
        filters: [
          { type: 'condition', condition: { field: 'host.name', operator: 'is', value: 'a' } },
        ],
      })
    );
    await waitFor(() => expect(parentApi?.filters$.getValue()).toHaveLength(1));

    rerender(renderPreview({}));

    await waitFor(() => expect(parentApi?.filters$.getValue()).toBeUndefined());
    expect(childMounts).toHaveBeenCalledTimes(1);
  });
});

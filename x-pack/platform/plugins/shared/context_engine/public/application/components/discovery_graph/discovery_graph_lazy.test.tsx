/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen } from '@testing-library/react';
import React from 'react';
import { listKiTestAiIndex } from '../ki/list/test_helpers';
import type { DiscoveryGraphProps } from './discovery_graph';

const mockDiscoveryGraph = jest.fn(({ viewMode }: DiscoveryGraphProps) => (
  <div data-test-subj="mockDiscoveryGraph">{viewMode}</div>
));

jest.mock('./discovery_graph', () => ({
  __esModule: true,
  DiscoveryGraph: (props: DiscoveryGraphProps) => mockDiscoveryGraph(props),
}));

import { DiscoveryGraphLazy } from './discovery_graph_lazy';

const renderLazy = () =>
  render(
    <I18nProvider>
      <EuiProvider>
        <DiscoveryGraphLazy
          aiIndex={listKiTestAiIndex}
          viewMode="graph"
          onViewModeChange={jest.fn()}
        />
      </EuiProvider>
    </I18nProvider>
  );

describe('DiscoveryGraphLazy', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows the loading spinner until the lazy graph resolves', async () => {
    renderLazy();

    expect(screen.getByTestId('contextDiscoveryGraphPanelLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('mockDiscoveryGraph')).not.toBeInTheDocument();

    expect(await screen.findByTestId('mockDiscoveryGraph')).toHaveTextContent('graph');
    expect(screen.queryByTestId('contextDiscoveryGraphPanelLoading')).not.toBeInTheDocument();
    expect(mockDiscoveryGraph).toHaveBeenCalledWith(
      expect.objectContaining({
        aiIndex: listKiTestAiIndex,
        viewMode: 'graph',
      })
    );
  });
});

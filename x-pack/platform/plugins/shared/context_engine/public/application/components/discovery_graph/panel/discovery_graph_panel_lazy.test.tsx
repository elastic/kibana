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
import { listKiTestAiIndex } from '../../ki/list/test_helpers';
import type { DiscoveryGraphPanelProps } from './discovery_graph_panel';

const mockDiscoveryGraphPanel = jest.fn(({ viewMode }: DiscoveryGraphPanelProps) => (
  <div data-test-subj="mockDiscoveryGraphPanel">{viewMode}</div>
));

jest.mock('./discovery_graph_panel', () => ({
  __esModule: true,
  DiscoveryGraphPanel: (props: DiscoveryGraphPanelProps) => mockDiscoveryGraphPanel(props),
}));

import { DiscoveryGraphPanelLazy } from './discovery_graph_panel_lazy';

const renderLazy = () =>
  render(
    <I18nProvider>
      <EuiProvider>
        <DiscoveryGraphPanelLazy
          aiIndex={listKiTestAiIndex}
          viewMode="graph"
          onViewModeChange={jest.fn()}
        />
      </EuiProvider>
    </I18nProvider>
  );

describe('DiscoveryGraphPanelLazy', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('shows the loading spinner until the lazy panel resolves', async () => {
    renderLazy();

    expect(screen.getByTestId('contextDiscoveryGraphPanelLoading')).toBeInTheDocument();
    expect(screen.queryByTestId('mockDiscoveryGraphPanel')).not.toBeInTheDocument();

    expect(await screen.findByTestId('mockDiscoveryGraphPanel')).toHaveTextContent('graph');
    expect(screen.queryByTestId('contextDiscoveryGraphPanelLoading')).not.toBeInTheDocument();
    expect(mockDiscoveryGraphPanel).toHaveBeenCalledWith(
      expect.objectContaining({
        aiIndex: listKiTestAiIndex,
        viewMode: 'graph',
      })
    );
  });
});

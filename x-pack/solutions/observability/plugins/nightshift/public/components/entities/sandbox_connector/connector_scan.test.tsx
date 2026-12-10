/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { Router } from '@kbn/shared-ux-router';
import { createMemoryHistory } from 'history';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import { makeConnectorScans, makeScan } from '../../../data/source_scan/test_utils';
import {
  askAboutSource,
  ConnectorScanActions,
  ConnectorScanLine,
  connectorTypeLabel,
  scanSourceOf,
} from './connector_scan';

const connector = (name: string, type: string): SandboxConnector => ({
  id: 'gh',
  name,
  connector_type_id: type,
  is_preconfigured: false,
});

const renderUi = (ui: React.ReactElement) => {
  const history = createMemoryHistory();
  render(
    <I18nProvider>
      <QueryClientProvider client={new QueryClient()}>
        <Router history={history}>{ui}</Router>
      </QueryClientProvider>
    </I18nProvider>
  );
  return history;
};

describe('connector type and source', () => {
  it('shows readable types and treats a named HTTP connector as its source', () => {
    expect(connectorTypeLabel(connector('x', '.github'))).toBe('GitHub');
    expect(connectorTypeLabel(connector('x', '.pagerduty_mcp'))).toBe('PagerDuty');
    expect(connectorTypeLabel(connector('x', '.rootly'))).toBe('Rootly');
    expect(connectorTypeLabel(connector('customer-0', '.elasticsearch'))).toBe('Elasticsearch');
    expect(connectorTypeLabel(connector('Plain API', '.http'))).toBe('HTTP');
    expect(connectorTypeLabel(connector('Elastic PagerDuty HTTP', '.http'))).toBe('PagerDuty');
    expect(scanSourceOf(connector('My Rootly', '.http'))).toBe('rootly');
    expect(scanSourceOf(connector('Plain API', '.http'))).toBeUndefined();
  });
});

describe('ConnectorScanLine', () => {
  const line = (scan: ReturnType<typeof makeScan> | undefined, onRescan = jest.fn()) =>
    renderUi(
      <ConnectorScanLine
        connector={connector('GitHub', '.github')}
        scan={scan && makeConnectorScans(scan)}
        onRescan={onRescan}
      />
    );

  it('shows nothing without a scan', () => {
    line(undefined);
    expect(screen.queryByTestId('nightshiftConnectorScan-gh')).not.toBeInTheDocument();
  });

  it('shows progress while running', () => {
    line(makeScan({ state: 'running', counts: { teams: 0, services: 0, repos: 120 } }));
    expect(screen.getByTestId('nightshiftConnectorScan-gh')).toHaveTextContent('Scanning…');
    expect(screen.getByRole('progressbar')).toBeInTheDocument();
  });

  it('shows what was found with See what we found and Rescan when done', () => {
    const onRescan = jest.fn();
    const history = line(makeScan(), onRescan);
    expect(screen.getByTestId('nightshiftConnectorScan-gh')).toHaveTextContent(
      'Scanned 2 hours ago · 53 teams, 417 services'
    );
    fireEvent.click(screen.getByTestId('nightshiftConnectorScan-gh-seeFound'));
    expect(history.location.pathname).toBe('/services');
    expect(history.location.search).toBe('?learned_in=scan-1');
    fireEvent.click(screen.getByTestId('nightshiftConnectorScan-gh-rescan'));
    expect(onRescan).toHaveBeenCalled();
  });

  it('opens Services for an elasticsearch data scan, not the empty wiki', () => {
    const latest = makeScan({
      scan_id: 'es-scan-7',
      source: 'elasticsearch',
      connector_id: 'gh',
      counts: { teams: 0, services: 12 },
    });
    const history = renderUi(
      <ConnectorScanLine
        connector={connector('Overview - Production', '.elasticsearch')}
        scan={makeConnectorScans(latest)}
        onRescan={jest.fn()}
      />
    );
    fireEvent.click(screen.getByTestId('nightshiftConnectorScan-gh-seeFound'));
    expect(history.location.pathname).toBe('/services');
    const params = new URLSearchParams(history.location.search);
    expect(params.get('learned_in')).toBe('es-scan-7');
    expect(params.has('investigation')).toBe(false);
  });

  it('keeps the status on one line with the links beside it', () => {
    line(makeScan());
    const status = screen.getByTestId('nightshiftConnectorScan-gh');
    expect(status).toHaveStyleRule('flex-wrap', 'nowrap');
    expect(status.querySelector('[title^="Scanned"]')).not.toBeNull();
  });

  it('shows a failure with a hint and Retry', () => {
    const onRescan = jest.fn();
    line(makeScan({ state: 'failed', error: undefined }), onRescan);
    expect(screen.getByTestId('nightshiftConnectorScan-gh')).toHaveTextContent(
      'Failed 2 hours ago · check the API key'
    );
    fireEvent.click(screen.getByTestId('nightshiftConnectorScan-gh-retry'));
    expect(onRescan).toHaveBeenCalled();
  });

  it('shows an interruption with Run again, and Stopped plainly', () => {
    line(makeScan({ state: 'interrupted' }));
    expect(screen.getByTestId('nightshiftConnectorScan-gh')).toHaveTextContent(
      'Interrupted · Kibana restarted during the scan'
    );
    expect(screen.getByTestId('nightshiftConnectorScan-gh-runAgain')).toBeInTheDocument();
  });

  it('shows Stopped', () => {
    line(makeScan({ state: 'stopped' }));
    expect(screen.getByTestId('nightshiftConnectorScan-gh')).toHaveTextContent('Stopped');
  });
});

describe('ConnectorScanActions', () => {
  const actions = (scan: ReturnType<typeof makeScan> | undefined) => {
    const handlers = {
      onAsk: { onTalk: jest.fn(), onCopy: jest.fn() },
      onRescan: jest.fn(),
      onStop: jest.fn(),
    };
    const history = renderUi(
      <ConnectorScanActions
        connector={connector('GitHub', '.github')}
        source="github"
        scan={scan && makeConnectorScans(scan)}
        isBusy={false}
        {...handlers}
      />
    );
    return { ...handlers, history };
  };

  it('offers Stop while running, and no Rescan', () => {
    const { onStop } = actions(makeScan({ state: 'running' }));
    expect(screen.queryByTestId('nightshiftConnectorRescan-gh')).not.toBeInTheDocument();
    fireEvent.click(screen.getByTestId('nightshiftConnectorStop-gh'));
    expect(onStop).toHaveBeenCalled();
  });

  it('offers Review suggestions, Rescan and Ask when done', () => {
    const { onAsk, onRescan, history } = actions(makeScan());
    const { onTalk } = onAsk;
    fireEvent.click(screen.getByTestId('nightshiftConnectorReview-gh'));
    expect(history.location.search).toContain('source=gh');
    fireEvent.click(screen.getByTestId('nightshiftConnectorRescan-gh'));
    expect(onRescan).toHaveBeenCalled();
    fireEvent.click(screen.getByTestId('nightshiftConnectorAsk-gh'));
    fireEvent.click(screen.getByTestId('nightshiftAgentAction-talk'));
    expect(onTalk).toHaveBeenCalled();
    expect(screen.queryByTestId('nightshiftConnectorStop-gh')).not.toBeInTheDocument();
  });

  it('builds the agent prompt', () => {
    expect(askAboutSource('GitHub')).toBe('Help me gather context from GitHub');
  });
});

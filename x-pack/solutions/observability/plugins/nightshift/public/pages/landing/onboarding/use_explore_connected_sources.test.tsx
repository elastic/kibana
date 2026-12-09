/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, waitFor } from '@testing-library/react';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import { useKibana } from '../../../hooks/use_kibana';
import { adoptSessionScans } from '../../../components/entities/sandbox_connector/use_scan_feed';
import { useScans } from '../../../data/source_scan/use_scans';
import { useStartDataScan } from '../../../data/source_scan/use_start_data_scan';
import { useStartSourceScan } from '../../../data/source_scan/use_source_scan';
import { makeConnectorScans, makeScan } from '../../../data/source_scan/test_utils';
import { useExploreConnectedSources } from './use_explore_connected_sources';

jest.mock('../../../data/sandbox_connectors/use_connectors_by_type');
jest.mock('../../../data/source_scan/use_scans');
jest.mock('../../../hooks/use_kibana', () => ({ useKibana: jest.fn() }));
jest.mock('../../../components/entities/sandbox_connector/use_scan_feed', () => ({
  adoptSessionScans: jest.fn(),
}));
jest.mock('../../../data/source_scan/use_start_data_scan');
jest.mock('../../../data/source_scan/use_source_scan');

const connector = (id: string, type: string) =>
  ({ id, name: id, connector_type_id: type }) as unknown as SandboxConnector;

const group = (type: string, connectors: SandboxConnector[]) => ({
  actionType: { id: type, name: type, description: '' },
  connectors,
  assignedCount: connectors.length,
});

const startDataScan = jest.fn();
const startScan = jest.fn();
const fetchFeed = jest.fn();

const setup = ({
  groups = [
    group('.github', [connector('gh', '.github')]),
    group('.rootly', [connector('rt', '.rootly')]),
    group('.pagerduty_mcp', []),
    group('.elasticsearch', [connector('es', '.elasticsearch')]),
  ],
  assignedIds = ['gh', 'rt', 'es'],
  scans = [] as ReturnType<typeof makeConnectorScans>[],
  loading = false,
}: {
  groups?: ReturnType<typeof group>[];
  assignedIds?: string[];
  scans?: ReturnType<typeof makeConnectorScans>[];
  loading?: boolean;
} = {}) => {
  jest
    .mocked(useConnectorsByType)
    .mockReturnValue({ groups, isLoading: loading, agent: { assignedIds } } as never);
  jest.mocked(useScans).mockReturnValue({ connectors: scans, isLoading: false } as never);
  startDataScan.mockReturnValue({ start: true, reason: 'no-scan' });
  jest.mocked(useStartDataScan).mockReturnValue({ startDataScan, isLoading: false } as never);
  jest.mocked(useKibana).mockReturnValue({
    services: { nightshiftInvestigations: { investigationsClient: { fetch: fetchFeed } } },
  } as never);
  jest.mocked(useStartSourceScan).mockReturnValue({ startScan } as never);
};

function Probe() {
  useExploreConnectedSources();
  return <div data-test-subj="probe" />;
}

describe('useExploreConnectedSources', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    fetchFeed.mockResolvedValue({ nodes: [] });
  });

  it('starts one scan per connected connector of every scannable type, once', () => {
    setup();
    const { rerender } = render(<Probe />);
    rerender(<Probe />);
    expect(startDataScan).toHaveBeenCalledTimes(1);
    expect(startScan).toHaveBeenCalledTimes(3);
    expect(startScan).toHaveBeenCalledWith('github', 'gh', { checkFirst: true });
    expect(startScan).toHaveBeenCalledWith('rootly', 'rt', { checkFirst: true });
    // Elasticsearch is scanned through its connector, not the local cluster.
    expect(startScan).toHaveBeenCalledWith('elasticsearch', 'es', { checkFirst: false });
  });

  it('starts a scan for each Elasticsearch connector', () => {
    setup({
      groups: [
        group('.elasticsearch', [
          connector('es1', '.elasticsearch'),
          connector('es2', '.elasticsearch'),
        ]),
      ],
      assignedIds: ['es1', 'es2'],
    });
    render(<Probe />);
    expect(startScan).toHaveBeenCalledTimes(2);
  });

  it('starts the local data scan with no connectors at all, without waiting for them', () => {
    setup({ loading: true, groups: [], assignedIds: [] });
    render(<Probe />);
    expect(startDataScan).toHaveBeenCalledTimes(1);
    expect(startScan).not.toHaveBeenCalled();
  });

  it('skips connectors with a running or fresh scan', () => {
    setup({
      scans: [
        makeConnectorScans(makeScan({ source: 'github', connector_id: 'gh', state: 'running' })),
        makeConnectorScans(
          makeScan({
            source: 'rootly',
            connector_id: 'rt',
            finished_at: new Date(Date.now() - 60 * 1000).toISOString(),
          })
        ),
      ],
    });
    render(<Probe />);
    // Only the Elasticsearch connector, which has no scan yet, is started.
    expect(startScan).toHaveBeenCalledTimes(1);
    expect(startScan).toHaveBeenCalledWith('elasticsearch', 'es', expect.anything());
  });

  it('starts nothing for scannable types with no connector', () => {
    setup({ groups: [group('.github', []), group('.rootly', []), group('.http', [])] });
    render(<Probe />);
    expect(startScan).not.toHaveBeenCalled();
  });

  it('does not break render when a start throws', () => {
    setup();
    startDataScan.mockImplementationOnce(() => {
      throw new Error('boom');
    });
    startScan.mockImplementation(() => {
      throw new Error('boom');
    });
    const { getByTestId } = render(<Probe />);
    expect(getByTestId('probe')).toBeInTheDocument();
    startScan.mockReset();
  });

  const freshGithub = () => [
    makeConnectorScans(
      makeScan({
        scan_id: 'scan-fresh',
        source: 'github',
        connector_id: 'gh',
        finished_at: new Date(Date.now() - 60 * 1000).toISOString(),
      })
    ),
  ];
  const githubOnly = { groups: [group('.github', [connector('gh', '.github')])] };

  it('scans connected connectors that are not assigned to the agent too', () => {
    setup({ ...githubOnly, assignedIds: [] });
    render(<Probe />);
    expect(startScan).toHaveBeenCalledWith('github', 'gh', { checkFirst: true });
  });

  it('puts a recently finished scan on the graph while the server still has its feed', async () => {
    fetchFeed.mockResolvedValue({ nodes: [{ id: 'service:a' }] });
    setup({ ...githubOnly, scans: freshGithub() });
    render(<Probe />);
    await waitFor(() => expect(adoptSessionScans).toHaveBeenCalledWith(['scan-fresh']));
    expect(startScan).not.toHaveBeenCalled();
  });

  it('scans a recently finished source again when its feed is gone', async () => {
    fetchFeed.mockResolvedValue({ nodes: [] });
    setup({ ...githubOnly, scans: freshGithub() });
    render(<Probe />);
    await waitFor(() =>
      expect(startScan).toHaveBeenCalledWith('github', 'gh', { checkFirst: true })
    );
    expect(adoptSessionScans).not.toHaveBeenCalled();
  });

  it('does not start a second scan for a running one: it is joined as it is', async () => {
    setup({
      ...githubOnly,
      scans: [
        makeConnectorScans(makeScan({ source: 'github', connector_id: 'gh', state: 'running' })),
      ],
    });
    render(<Probe />);
    await Promise.resolve();
    expect(startScan).not.toHaveBeenCalled();
    expect(fetchFeed).not.toHaveBeenCalled();
  });
});

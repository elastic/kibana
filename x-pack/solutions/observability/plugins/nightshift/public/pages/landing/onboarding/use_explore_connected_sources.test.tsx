/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import type { SandboxConnector } from '@kbn/nightshift-investigations-plugin/common';
import { useConnectorsByType } from '../../../data/sandbox_connectors/use_connectors_by_type';
import { useScans } from '../../../data/source_scan/use_scans';
import { useStartDataScan } from '../../../data/source_scan/use_start_data_scan';
import { useStartSourceScan } from '../../../data/source_scan/use_source_scan';
import { makeConnectorScans, makeScan } from '../../../data/source_scan/test_utils';
import { useExploreConnectedSources } from './use_explore_connected_sources';

jest.mock('../../../data/sandbox_connectors/use_connectors_by_type');
jest.mock('../../../data/source_scan/use_scans');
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
  jest.mocked(useStartDataScan).mockReturnValue({ startDataScan, isLoading: false } as never);
  jest.mocked(useStartSourceScan).mockReturnValue({ startScan } as never);
};

function Probe() {
  useExploreConnectedSources();
  return <div data-test-subj="probe" />;
}

describe('useExploreConnectedSources', () => {
  beforeEach(() => jest.clearAllMocks());

  it('starts the data scan and one scan per connected scannable connector, once', () => {
    setup();
    const { rerender } = render(<Probe />);
    rerender(<Probe />);
    expect(startDataScan).toHaveBeenCalledTimes(1);
    expect(startScan).toHaveBeenCalledTimes(2);
    expect(startScan).toHaveBeenCalledWith('github', 'gh', { checkFirst: true });
    expect(startScan).toHaveBeenCalledWith('rootly', 'rt', { checkFirst: true });
  });

  it('waits for the connectors to load', () => {
    setup({ loading: true });
    render(<Probe />);
    expect(startScan).not.toHaveBeenCalled();
  });

  it('starts no data scan when no data source was connected on Add data', () => {
    setup({ assignedIds: ['gh', 'rt'] });
    render(<Probe />);
    expect(startDataScan).not.toHaveBeenCalled();
    expect(startScan).toHaveBeenCalledTimes(2);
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
    expect(startScan).not.toHaveBeenCalled();
  });

  it('starts nothing for unconnected or unassigned connectors', () => {
    setup({ assignedIds: [] });
    render(<Probe />);
    expect(startScan).not.toHaveBeenCalled();
    expect(startDataScan).not.toHaveBeenCalled();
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
});

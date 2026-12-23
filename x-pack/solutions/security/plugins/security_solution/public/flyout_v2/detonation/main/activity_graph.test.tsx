/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render } from '@testing-library/react';
import { EuiProvider } from '@elastic/eui';
import {
  ActivityGraph,
  DETONATION_ACTIVITY_GRAPH_TEST_ID,
  detonationGraphEdgeTestId,
  detonationGraphNodeTestId,
} from './activity_graph';
import { ACTIVITY_GRAPH, NETWORK_ROWS, REPORT } from '../report_data';

const renderGraph = () =>
  render(
    <EuiProvider>
      <ActivityGraph />
    </EuiProvider>
  );

describe('<ActivityGraph />', () => {
  it('has a title with the number of processes and network hosts', () => {
    const { getByTestId } = renderGraph();

    expect(getByTestId(DETONATION_ACTIVITY_GRAPH_TEST_ID)).toHaveTextContent(
      'Process and network activity (4 · 3)'
    );
  });

  it('shows the detonated file with its score', () => {
    const { getByTestId } = renderGraph();

    const node = getByTestId(detonationGraphNodeTestId('file'));
    expect(node).toHaveTextContent(REPORT.fileName);
    expect(node).toHaveTextContent(String(REPORT.score));
    expect(node).toHaveTextContent('Detonated file');
  });

  it('shows the processes the file started', () => {
    const { getByTestId } = renderGraph();

    expect(getByTestId(detonationGraphNodeTestId('p1'))).toHaveTextContent('svchost32.exe');
    expect(getByTestId(detonationGraphNodeTestId('p1'))).toHaveTextContent('Malicious');
    expect(getByTestId(detonationGraphNodeTestId('p4'))).toHaveTextContent('powershell.exe');
    expect(getByTestId(detonationGraphNodeTestId('p2'))).toHaveTextContent('cmd.exe');
    expect(getByTestId(detonationGraphNodeTestId('p3'))).toHaveTextContent('Injected');
  });

  it('shows the network hosts with the same flags as the network data', () => {
    const { getByTestId } = renderGraph();

    ['n1', 'n2', 'n3'].forEach((id) => {
      const row = NETWORK_ROWS.find((networkRow) => networkRow.id === id);
      expect(getByTestId(detonationGraphNodeTestId(id))).toHaveTextContent(row?.host ?? 'missing');
      expect(getByTestId(detonationGraphNodeTestId(id))).toHaveTextContent(row?.flag ?? 'missing');
    });
  });

  it('draws a labeled edge for every link, from a process to what it connected to', () => {
    const { getByTestId, getAllByText } = renderGraph();

    ACTIVITY_GRAPH.edges.forEach(({ id, label }) => {
      expect(getByTestId(detonationGraphEdgeTestId(id))).toBeInTheDocument();
      expect(getAllByText(label, { selector: 'div' }).length).toBeGreaterThan(0);
    });
    expect(getAllByText(':443')).toHaveLength(2);
  });

  it('only links nodes that exist', () => {
    const ids = new Set(ACTIVITY_GRAPH.nodes.map(({ id }) => id));

    ACTIVITY_GRAPH.edges.forEach(({ from, to }) => {
      expect(ids.has(from)).toBe(true);
      expect(ids.has(to)).toBe(true);
    });
  });

  it('has a label for assistive technology', () => {
    const { getByRole } = renderGraph();

    expect(getByRole('img', { name: 'Process and network activity' })).toBeInTheDocument();
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { Node } from '@xyflow/react';
import type { AnalyticsMapNodeElement } from '@kbn/ml-data-frame-analytics-utils';
import { JOB_MAP_NODE_TYPES } from '@kbn/ml-data-frame-analytics-utils';
import { JobMapReactFlow } from './job_map_react_flow';

const mockAddWarning = jest.fn();

jest.mock('../../../../contexts/kibana', () => ({
  useNotifications: () => ({ toasts: { addWarning: mockAddWarning } }),
}));

// React Flow hides unmeasured nodes. JSDOM does not perform layout.
jest.mock('../apply_job_map_dagre_layout', () => ({
  applyJobMapDagreLayout: (nodes: Node[]) =>
    nodes.map((node) => ({ ...node, initialWidth: 160, initialHeight: 80 })),
}));

const job = { id: 'flights-analytics', label: 'flights', type: JOB_MAP_NODE_TYPES.ANALYTICS };

const renderMap = (data: AnalyticsMapNodeElement['data'] = job) => {
  const onSelectNodeData = jest.fn();
  render(
    <JobMapReactFlow
      elements={[{ data }]}
      width={600}
      height={400}
      resetViewportSignal={0}
      selectedNodeId={undefined}
      onSelectNodeData={onSelectNodeData}
      onClearSelection={jest.fn()}
    />
  );

  const node = screen.getByRole('button', { name: data.label });
  return { node, onSelectNodeData };
};

describe('JobMapReactFlow', () => {
  const originalResizeObserver = window.ResizeObserver;

  beforeAll(() => {
    window.ResizeObserver = jest.fn().mockImplementation(() => ({
      observe: jest.fn(),
      unobserve: jest.fn(),
      disconnect: jest.fn(),
    }));
  });

  afterAll(() => {
    window.ResizeObserver = originalResizeObserver;
  });

  it('tabs directly to the node without a second stop on its wrapper', async () => {
    // Keep React Flow's viewport animation out of the keyboard test.
    jest.useFakeTimers();
    try {
      const user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
      const { node } = renderMap();
      await user.tab();
      expect(document.activeElement).toBe(node);
      await user.tab();
      expect(document.activeElement).toBe(document.body);
    } finally {
      jest.useRealTimers();
    }
  });

  it.each(['Enter', ' '])('opens details once for %p on a focusable node', (key) => {
    const { node, onSelectNodeData } = renderMap();
    expect(node.tabIndex).toBe(0);
    fireEvent.keyDown(node, { key: 'ArrowRight' });
    expect(onSelectNodeData).not.toHaveBeenCalled();

    expect(fireEvent.keyDown(node, { key })).toBe(false);
    fireEvent.keyDown(node, { key, repeat: true });
    fireEvent.keyUp(node, { key });
    expect(onSelectNodeData).toHaveBeenCalledTimes(1);
    expect(onSelectNodeData).toHaveBeenCalledWith(expect.objectContaining(job));
  });

  it('opens details once when clicking the label', () => {
    const { onSelectNodeData } = renderMap();
    fireEvent.click(screen.getByText(job.label));
    expect(onSelectNodeData).toHaveBeenCalledTimes(1);
    expect(onSelectNodeData).toHaveBeenCalledWith(expect.objectContaining(job));
  });

  it('warns once instead of opening details for a missing job', () => {
    const { node, onSelectNodeData } = renderMap({
      ...job,
      type: JOB_MAP_NODE_TYPES.ANALYTICS_JOB_MISSING,
    });
    fireEvent.keyDown(node, { key: ' ' });
    expect(mockAddWarning).toHaveBeenCalledTimes(1);
    expect(onSelectNodeData).not.toHaveBeenCalled();
  });
});

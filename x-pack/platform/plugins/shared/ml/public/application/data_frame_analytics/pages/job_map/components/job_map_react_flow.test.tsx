/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import type { AnalyticsMapNodeElement } from '@kbn/ml-data-frame-analytics-utils';
import { JOB_MAP_NODE_TYPES } from '@kbn/ml-data-frame-analytics-utils';
import { JobMapReactFlow } from './job_map_react_flow';

const mockAddWarning = jest.fn();

jest.mock('../../../../contexts/kibana', () => ({
  useNotifications: () => ({ toasts: { addWarning: mockAddWarning } }),
}));

jest.mock('@xyflow/react/dist/style.css', () => ({}));

const job = { id: 'flights-analytics', label: 'flights', type: JOB_MAP_NODE_TYPES.ANALYTICS };

const renderMap = (data: AnalyticsMapNodeElement['data'] = job) => {
  const onSelectNodeData = jest.fn();
  const { container } = render(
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

  const node = container.querySelector<HTMLElement>('.react-flow__node');
  if (!node) {
    throw new Error('Expected a job map node');
  }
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

  it('leaves activation of embedded controls to the control', () => {
    const { node, onSelectNodeData } = renderMap();
    const button = document.createElement('button');
    node.appendChild(button);
    fireEvent.keyDown(button, { key: 'Enter' });
    fireEvent.click(button);
    expect(onSelectNodeData).not.toHaveBeenCalled();
  });

  it('does not open details for an empty job label', () => {
    const { node, onSelectNodeData } = renderMap({ ...job, label: '' });
    fireEvent.keyDown(node, { key: 'Enter' });
    fireEvent.click(node);
    expect(onSelectNodeData).not.toHaveBeenCalled();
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

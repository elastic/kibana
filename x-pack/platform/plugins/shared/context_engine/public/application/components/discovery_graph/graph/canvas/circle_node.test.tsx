/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import React from 'react';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../../settings/defaults';
import { DiscoveryGraphSettingsProvider } from '../../settings/settings_context';
import { getShapePath } from '../shapes/shape_path';
import { CircleNode } from './circle_node';
import type { DiscoveryFlowNode } from './to_flow_node';
import type { DiscoveryNodeData } from './to_flow_node';

const baseNodeProps: Omit<NodeProps<DiscoveryFlowNode>, 'data' | 'selected' | 'type' | 'id'> = {
  dragging: false,
  zIndex: 1,
  selectable: false,
  deletable: false,
  draggable: false,
  isConnectable: false,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
};

const createCircleNodeProps = (
  data: DiscoveryNodeData,
  options: { id?: string; selected?: boolean } = {}
): NodeProps<DiscoveryFlowNode> => ({
  ...baseNodeProps,
  id: options.id ?? 'test-node',
  type: 'circle',
  selected: options.selected ?? false,
  data,
});

const renderCircleNode = (
  props: NodeProps<DiscoveryFlowNode>,
  initialSettings = DEFAULT_DISCOVERY_GRAPH_SETTINGS
) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphSettingsProvider initialSettings={initialSettings}>
          <ReactFlowProvider>
            <CircleNode {...props} />
          </ReactFlowProvider>
        </DiscoveryGraphSettingsProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('CircleNode', () => {
  it('renders a focusable non-container node as a button with an accessible name', () => {
    const label = 'Facts';
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        key: 'fact',
        label,
        count: 12,
        r: 80,
        isContainer: false,
      })
    );

    const button = screen.getByRole('button', { name: 'Facts, 12' });
    expect(button).toBeInTheDocument();
    expect(screen.getByText('12')).toBeInTheDocument();
  });

  it('renders a container without a button, hidden from assistive tech, and no visible label', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        key: 'fact',
        label: 'Facts',
        count: 5,
        r: 80,
        isContainer: true,
      })
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByText('Facts')).not.toBeInTheDocument();
    const shell = document.querySelector('[aria-hidden="true"]');
    expect(shell).toBeInTheDocument();
    expect(shell).toHaveStyle({ pointerEvents: 'none' });
  });

  it('gives a selected container pointer-events auto', () => {
    renderCircleNode(
      createCircleNodeProps(
        {
          level: 'type',
          key: 'fact.query',
          label: 'Playbooks',
          r: 60,
          isContainer: true,
        },
        { selected: true }
      )
    );

    const shell = document.querySelector('[aria-hidden="true"]');
    expect(shell).toHaveStyle({ pointerEvents: 'auto' });
  });

  it('does not render a button for a non-focusable KI-level node', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'ki',
        key: 'idx:1',
        label: 'doc:1',
        r: 20,
        isContainer: false,
      })
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.getByText('doc:1')).toBeInTheDocument();
  });

  it('positions the shape svg absolutely via className from the css prop', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        key: 'fact',
        label: 'Facts',
        count: 12,
        r: 80,
        isContainer: false,
      })
    );

    const svg = document.querySelector('svg[viewBox="0 0 100 100"]');
    expect(svg).toBeInTheDocument();
    expect(svg?.className).toBeTruthy();
    expect(svg).toHaveStyle({ position: 'absolute' });
    const button = screen.getByRole('button', { name: 'Facts, 12' });
    expect(button.querySelector('svg')).toBe(svg);
    expect(button.textContent).toContain('Facts');
  });

  it('draws the configured shape path and hides the count when showCount is false', () => {
    const hexPath = getShapePath('hexagon');
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        key: 'fact',
        label: 'Facts',
        count: 99,
        r: 80,
        isContainer: false,
      }),
      {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
        geometry: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
          shapes: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry.shapes, group: 'hexagon' },
          borderWidths: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry.borderWidths, group: 4 },
        },
        labels: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels, showCount: false },
      }
    );

    const path = document.querySelector('.discovery-graph-node-shape-fill');
    expect(path).toHaveAttribute('d', hexPath);
    expect(path).toHaveAttribute('stroke-width', '4');
    expect(screen.queryByText('99')).not.toBeInTheDocument();
  });

  it('uses per-level border width for type nodes', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'type',
        key: 'fact.query',
        label: 'Queries',
        count: 3,
        r: 60,
        isContainer: false,
      }),
      {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
        geometry: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
          borderWidths: { group: 1, type: 5, ki: 0 },
        },
      }
    );

    const path = document.querySelector('.discovery-graph-node-shape-fill');
    expect(path).toHaveAttribute('stroke-width', '5');
  });

  it('passes the node key and geometry blob settings into blob path generation', () => {
    const { blobLobes, blobIrregularity, blobAngleJitter, blobRipples, blobSmoothness, blobSeed } =
      DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry;
    const blobPath = getShapePath('blob', {
      seed: 'entity.person',
      blobLobes,
      blobIrregularity,
      blobAngleJitter,
      blobRipples,
      blobSmoothness,
      blobSeed,
    });
    renderCircleNode(
      createCircleNodeProps({
        level: 'type',
        key: 'entity.person',
        label: 'person',
        count: 8,
        r: 60,
        isContainer: false,
      }),
      {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
        geometry: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
          shapes: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry.shapes, type: 'blob' },
        },
      }
    );

    const path = document.querySelector('.discovery-graph-node-shape-fill');
    expect(path).toHaveAttribute('d', blobPath);
  });

  it('renders the label above the shape with no pointer events on the label wrapper', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'type',
        key: 'entity.person',
        label: 'person',
        count: 8,
        r: 60,
        isContainer: false,
      }),
      {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
        labels: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels,
          positions: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels.positions, type: 'above' },
        },
      }
    );

    expect(screen.getByText('person')).toBeInTheDocument();
    const labelWrapper = document.querySelector('.discovery-graph-outside-circle-label');
    expect(labelWrapper).toHaveStyle({
      position: 'absolute',
      pointerEvents: 'none',
      transform: 'translate(-50%, -100%)',
    });
  });

  it('renders the label below the shape outside the node box', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        key: 'entity',
        label: 'Entities',
        count: 2,
        r: 80,
        isContainer: false,
      }),
      {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
        labels: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels,
          positions: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels.positions, group: 'below' },
        },
      }
    );

    const labelWrapper = document.querySelector('.discovery-graph-outside-circle-label');
    expect(labelWrapper).toHaveStyle({
      position: 'absolute',
      pointerEvents: 'none',
      transform: 'translate(-50%, 100%)',
    });
  });

  it('uses per-level font size ratio for the label', () => {
    const r = 80;
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        key: 'fact',
        label: 'Facts',
        count: 1,
        r,
        isContainer: false,
      }),
      {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
        labels: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels,
          fontSizeRatios: { group: 0.4, type: 0.5, ki: 0.5 },
        },
      }
    );

    const labelGroup = document.querySelector('.discovery-graph-inside-circle-label > div');
    expect(labelGroup).toHaveStyle({ fontSize: `${r * 0.4}px` });
  });

  it('centers inside labels on the shape', () => {
    renderCircleNode(
      createCircleNodeProps({
        level: 'group',
        key: 'fact',
        label: 'Facts',
        count: 2,
        r: 80,
        isContainer: false,
      }),
      {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
        labels: {
          ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels,
          positions: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels.positions, group: 'inside' },
        },
      }
    );

    const labelWrapper = document.querySelector('.discovery-graph-inside-circle-label');
    expect(labelWrapper).toHaveStyle({
      position: 'absolute',
      transform: 'translate(-50%, -50%)',
      textAlign: 'center',
    });
    expect(document.querySelector('.discovery-graph-outside-circle-label')).not.toBeInTheDocument();
  });
});

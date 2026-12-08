/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import React from 'react';
import { DEFAULT_DISCOVERY_GRAPH_SETTINGS } from '../../settings/defaults';
import { DiscoveryGraphSettingsProvider } from '../../settings/settings_context';
import { getShapePath } from '../shapes/shape_path';
import { DotNode } from './dot_node';
import type { DiscoveryFlowNode, DiscoveryNodeData } from './to_flow_node';

const mockUseShowLabel = jest.fn<boolean, [number]>();

jest.mock('./use_show_label', () => ({
  useShowLabel: (fontSize: number) => mockUseShowLabel(fontSize),
}));

const baseNodeProps: Omit<NodeProps<DiscoveryFlowNode>, 'data' | 'selected' | 'type' | 'id'> = {
  dragging: false,
  zIndex: 3,
  selectable: false,
  deletable: false,
  draggable: false,
  isConnectable: false,
  positionAbsoluteX: 0,
  positionAbsoluteY: 0,
};

const createDotNodeProps = (data: DiscoveryNodeData): NodeProps<DiscoveryFlowNode> => ({
  ...baseNodeProps,
  id: 'ki-node',
  type: 'dot',
  selected: false,
  data,
});

const renderDotNode = (
  data: DiscoveryNodeData,
  initialSettings = DEFAULT_DISCOVERY_GRAPH_SETTINGS
) =>
  render(
    <EuiProvider>
      <DiscoveryGraphSettingsProvider initialSettings={initialSettings}>
        <ReactFlowProvider>
          <DotNode {...createDotNodeProps(data)} />
        </ReactFlowProvider>
      </DiscoveryGraphSettingsProvider>
    </EuiProvider>
  );

const KI_DATA: DiscoveryNodeData = {
  level: 'ki',
  key: 'idx:ki-42',
  label: 'backing-1:ki-42',
  r: 25,
  isContainer: false,
};

describe('DotNode', () => {
  beforeEach(() => {
    mockUseShowLabel.mockReset();
  });

  it('exposes role img with an aria-label matching the node label', () => {
    mockUseShowLabel.mockReturnValue(false);

    renderDotNode(KI_DATA);

    expect(screen.getByRole('img', { name: KI_DATA.label })).toBeInTheDocument();
  });

  it('sets title when the label is not shown', () => {
    mockUseShowLabel.mockReturnValue(false);

    renderDotNode(KI_DATA);

    expect(screen.getByRole('img', { name: KI_DATA.label })).toHaveAttribute(
      'title',
      KI_DATA.label
    );
    expect(screen.queryByText(KI_DATA.label)).not.toBeInTheDocument();
  });

  it('shows the visible label only when useShowLabel returns true', () => {
    mockUseShowLabel.mockReturnValue(true);

    renderDotNode(KI_DATA);

    const img = screen.getByRole('img', { name: KI_DATA.label });
    expect(img).not.toHaveAttribute('title');
    expect(screen.getByText(KI_DATA.label)).toBeInTheDocument();
    expect(mockUseShowLabel).toHaveBeenCalledWith(
      KI_DATA.r * DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels.fontSizeRatios.ki
    );
  });

  it('uses fontSizeRatios.ki for the visible label size', () => {
    mockUseShowLabel.mockReturnValue(true);

    renderDotNode(KI_DATA, {
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      labels: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels,
        fontSizeRatios: { group: 0.5, type: 0.5, ki: 0.35 },
      },
    });

    const label = document.querySelector('.discovery-graph-ki-dot-label');
    expect(label).toHaveStyle({ fontSize: `${KI_DATA.r * 0.35}px` });
  });

  it('positions the KI label below the dot by default', () => {
    mockUseShowLabel.mockReturnValue(true);

    renderDotNode(KI_DATA);

    const label = document.querySelector('.discovery-graph-ki-dot-label');
    expect(label).toHaveStyle({
      transform: 'translate(-50%, 100%)',
      textAlign: 'center',
    });
  });

  it('positions the KI label above the dot when configured', () => {
    mockUseShowLabel.mockReturnValue(true);

    renderDotNode(KI_DATA, {
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      labels: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels,
        positions: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels.positions, ki: 'above' },
      },
    });

    const label = document.querySelector('.discovery-graph-ki-dot-label');
    expect(label).toHaveStyle({ transform: 'translate(-50%, -100%)' });
  });

  it('positions the KI label inside the dot when configured', () => {
    mockUseShowLabel.mockReturnValue(true);

    renderDotNode(KI_DATA, {
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      labels: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels,
        positions: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels.positions, ki: 'inside' },
      },
    });

    const label = document.querySelector('.discovery-graph-ki-dot-label');
    expect(label).toHaveStyle({ transform: 'translate(-50%, -50%)' });
  });

  it('never shows a KI label when showKiLabels is false', () => {
    mockUseShowLabel.mockReturnValue(true);

    renderDotNode(KI_DATA, {
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      labels: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.labels, showKiLabels: false },
    });

    expect(screen.queryByText(KI_DATA.label)).not.toBeInTheDocument();
  });

  it('renders a solid fill and respects kiDotSizeRatio on the shape wrapper', () => {
    mockUseShowLabel.mockReturnValue(false);

    renderDotNode(KI_DATA, {
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      geometry: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
        kiDotSizeRatio: 0.25,
        borderWidths: { group: 1, type: 1, ki: 2 },
      },
    });

    const path = document.querySelector('.discovery-graph-node-shape-fill');
    expect(path).toHaveAttribute('fill-opacity', '1');
    expect(path).toHaveAttribute('stroke-width', '2');
    const shapeBox = path?.parentElement?.parentElement;
    expect(shapeBox).toHaveStyle({ width: '25%' });
  });

  it('omits stroke paint when ki border width is zero', () => {
    mockUseShowLabel.mockReturnValue(false);

    renderDotNode(KI_DATA, {
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      geometry: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
        borderWidths: { group: 1, type: 1, ki: 0 },
      },
    });

    const path = document.querySelector('.discovery-graph-node-shape-fill');
    expect(path).toHaveAttribute('stroke', 'none');
    expect(path).toHaveAttribute('stroke-width', '0');
  });

  it('sets svg overflow visible so dot strokes are not clipped', () => {
    mockUseShowLabel.mockReturnValue(false);

    renderDotNode(KI_DATA);

    const svg = document.querySelector('svg[viewBox="0 0 100 100"]');
    expect(svg).toHaveStyle({ overflow: 'visible' });
  });

  it('passes the node key and geometry blob settings when ki shape is blob', () => {
    mockUseShowLabel.mockReturnValue(false);

    const { blobLobes, blobIrregularity, blobAngleJitter, blobRipples, blobSmoothness, blobSeed } =
      DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry;
    const blobPath = getShapePath('blob', {
      seed: KI_DATA.key,
      blobLobes,
      blobIrregularity,
      blobAngleJitter,
      blobRipples,
      blobSmoothness,
      blobSeed,
    });

    renderDotNode(KI_DATA, {
      ...DEFAULT_DISCOVERY_GRAPH_SETTINGS,
      geometry: {
        ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry,
        shapes: { ...DEFAULT_DISCOVERY_GRAPH_SETTINGS.geometry.shapes, ki: 'blob' },
      },
    });

    const path = document.querySelector('.discovery-graph-node-shape-fill');
    expect(path).toHaveAttribute('d', blobPath);
  });
});

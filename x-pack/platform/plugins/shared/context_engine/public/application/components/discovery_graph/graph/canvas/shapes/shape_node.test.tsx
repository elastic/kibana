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
import { TYPE_LABEL_MIN_RADIUS_PX } from '../../../constants';
import { LEVELS } from '../../levels';
import type { DiscoveryFlowNode, DiscoveryNodeData } from '../to_flow_node';
import { ShapeNode } from './shape_node';

const mockUseIsLargeOnScreen = jest.fn<boolean, [number, number]>();

jest.mock('../use_is_large_on_screen', () => ({
  useIsLargeOnScreen: (r: number, minRadiusPx: number) => mockUseIsLargeOnScreen(r, minRadiusPx),
}));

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

const baseData = {
  groupId: 'fact' as const,
  isDimmed: false,
  isLabelVisible: true,
  isContainer: false,
};

const createNodeProps = (
  type: 'circle' | 'diamond' | 'dot',
  data: DiscoveryNodeData,
  options: { id?: string; selected?: boolean } = {}
): NodeProps<DiscoveryFlowNode> => ({
  ...baseNodeProps,
  id: options.id ?? 'test-node',
  type,
  selected: options.selected ?? false,
  data,
});

const renderShapeNode = (props: NodeProps<DiscoveryFlowNode>) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ReactFlowProvider>
          <ShapeNode {...props} />
        </ReactFlowProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('ShapeNode', () => {
  beforeEach(() => {
    mockUseIsLargeOnScreen.mockReturnValue(true);
  });

  describe.each([
    { type: 'circle' as const, level: 'group' as const, label: 'Facts', r: 80, count: 12 },
    {
      type: 'diamond' as const,
      level: 'type' as const,
      label: 'Preference',
      r: 60,
      count: 294,
    },
  ])('$type node', ({ type, level, label, r, count }) => {
    it('renders a focusable non-container node as a button with an accessible name', () => {
      renderShapeNode(
        createNodeProps(type, {
          ...baseData,
          level,
          label,
          count,
          r,
        })
      );

      const button = screen.getByRole('button', { name: `${label}, ${count}` });
      expect(button).toBeInTheDocument();
      expect(screen.getByText(String(count))).toBeInTheDocument();
      expect(screen.getByText(label)).toHaveStyle({ textTransform: 'capitalize' });
    });

    it('renders a container without a button, hidden from assistive tech, and no visible label', () => {
      const containerLabel = type === 'circle' ? 'Facts' : 'Playbooks';
      const containerLevel = type === 'circle' ? 'group' : 'type';
      const containerR = type === 'circle' ? 80 : 60;

      renderShapeNode(
        createNodeProps(type, {
          ...baseData,
          level: containerLevel,
          label: containerLabel,
          count: 5,
          r: containerR,
          isContainer: true,
          isLabelVisible: false,
        })
      );

      expect(screen.queryByRole('button')).not.toBeInTheDocument();
      expect(screen.queryByText(containerLabel)).not.toBeInTheDocument();
      const shell = document.querySelector('[aria-hidden="true"]');
      expect(shell).toBeInTheDocument();
      expect(shell).toHaveStyle({ pointerEvents: 'none' });
    });

    it('gives a selected container pointer-events auto', () => {
      renderShapeNode(
        createNodeProps(
          type,
          {
            ...baseData,
            level: 'type',
            label: 'Playbooks',
            r: 60,
            isContainer: true,
            isLabelVisible: false,
          },
          { selected: true }
        )
      );

      const shell = document.querySelector('[aria-hidden="true"]');
      expect(shell).toHaveStyle({ pointerEvents: 'auto' });
    });

    it('hides the label when isLabelVisible is false', () => {
      const hiddenLabel = type === 'circle' ? 'Facts' : 'Known issue';

      renderShapeNode(
        createNodeProps(type, {
          ...baseData,
          level,
          label: hiddenLabel,
          count: 3,
          r,
          isLabelVisible: false,
        })
      );

      expect(screen.getByRole('button', { name: `${hiddenLabel}, 3` })).toBeInTheDocument();
      expect(screen.queryByText(hiddenLabel)).not.toBeInTheDocument();
    });

    it('applies the level dimmed opacity on the wrapper when isDimmed', () => {
      renderShapeNode(
        createNodeProps(type, {
          ...baseData,
          level,
          label,
          r,
          isDimmed: true,
        })
      );

      const button = screen.getByRole('button', { name: label });
      const wrapper = button.parentElement?.parentElement;
      expect(wrapper).not.toBeNull();
      expect(wrapper).toHaveStyle({ opacity: String(LEVELS[level].dimmedOpacity) });
    });

    it('styles the shape with inset box-shadow instead of border', () => {
      renderShapeNode(
        createNodeProps(type, {
          ...baseData,
          level,
          label,
          r,
        })
      );

      const button = screen.getByRole('button', { name: label });
      expect(window.getComputedStyle(button).boxShadow).toMatch(
        /inset 0 0 0 calc\(1px \/ var\(--discoveryGraphZoom\)\)/
      );
    });
  });

  it('shows the group label at any on-screen size (labelMinRadiusPx is zero)', () => {
    const label = 'Facts';
    const r = 80;
    const simulatedZoom = 0.25;
    mockUseIsLargeOnScreen.mockImplementation(
      (nodeR, minRadiusPx) => nodeR * simulatedZoom >= minRadiusPx
    );

    renderShapeNode(
      createNodeProps('circle', {
        ...baseData,
        level: 'group',
        label,
        count: 7,
        r,
      })
    );

    expect(mockUseIsLargeOnScreen).toHaveBeenCalledWith(r, LEVELS.group.labelMinRadiusPx);
    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('shows the label when isLabelVisible is true', () => {
    renderShapeNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label: 'Known issue',
        count: 42,
        r: 60,
        isLabelVisible: true,
      })
    );

    expect(screen.getByText('Known issue')).toHaveStyle({ textTransform: 'capitalize' });
  });

  it('hides the type label when r times zoom is below TYPE_LABEL_MIN_RADIUS_PX', () => {
    const label = 'Preference';
    const r = 60;
    const simulatedZoom = TYPE_LABEL_MIN_RADIUS_PX / r - 0.01;
    mockUseIsLargeOnScreen.mockImplementation(
      (nodeR, minRadiusPx) => nodeR * simulatedZoom >= minRadiusPx
    );

    renderShapeNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label,
        count: 10,
        r,
        isLabelVisible: true,
      })
    );

    expect(mockUseIsLargeOnScreen).toHaveBeenCalledWith(r, LEVELS.type.labelMinRadiusPx);
    expect(screen.queryByText(label)).not.toBeInTheDocument();
  });

  it('shows the type label when r times zoom is at least TYPE_LABEL_MIN_RADIUS_PX', () => {
    const label = 'Preference';
    const r = 60;
    const simulatedZoom = TYPE_LABEL_MIN_RADIUS_PX / r;
    mockUseIsLargeOnScreen.mockImplementation(
      (nodeR, minRadiusPx) => nodeR * simulatedZoom >= minRadiusPx
    );

    renderShapeNode(
      createNodeProps('diamond', {
        ...baseData,
        level: 'type',
        label,
        count: 10,
        r,
        isLabelVisible: true,
      })
    );

    expect(screen.getByText(label)).toBeInTheDocument();
  });

  it('renders nothing for a dot node', () => {
    const label = 'backing-1:ki-42';

    renderShapeNode(
      createNodeProps('dot', {
        level: 'ki',
        groupId: 'fact',
        label,
        r: 40,
        dotR: 3,
        isContainer: false,
        isDimmed: false,
        isLabelVisible: true,
      })
    );

    expect(screen.queryByRole('button')).not.toBeInTheDocument();
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(screen.queryByText(label)).not.toBeInTheDocument();
  });
});

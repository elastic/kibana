/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider, transparentize, useEuiTheme } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { fireEvent, render, renderHook, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ReactFlowProvider, type NodeProps } from '@xyflow/react';
import React from 'react';
import { TYPE_LABEL_MIN_RADIUS_PX } from '../../../constants';
import { toScreenLength } from '../../../helpers';
import { GROUP_COLORS, LEVELS } from '../../levels';
import { HoverCardActionsContext } from '../hover_card/hover_card_context';
import type { DiscoveryFlowNode, DiscoveryNodeData } from '../to_flow_node';
import { ShapeNode } from './shape_node';

const mockUseIsLargeOnScreen = jest.fn<boolean, [number, number]>();

jest.mock('../use_is_large_on_screen', () => ({
  useIsLargeOnScreen: (r: number, minRadiusPx: number) => mockUseIsLargeOnScreen(r, minRadiusPx),
}));

const euiWrapper = ({ children }: { children: React.ReactNode }) => (
  <EuiProvider>{children}</EuiProvider>
);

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
  key: 'fact',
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

interface HoverActionMocks {
  show: jest.Mock;
  showOnFocus: jest.Mock;
  hide: jest.Mock;
  cardId?: string;
}

const createHoverActions = (cardId = 'discovery-hover-card'): HoverActionMocks => ({
  show: jest.fn(),
  showOnFocus: jest.fn(),
  hide: jest.fn(),
  cardId,
});

const renderShapeNode = (props: NodeProps<DiscoveryFlowNode>, hoverActions?: HoverActionMocks) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <ReactFlowProvider>
          {hoverActions === undefined ? (
            <ShapeNode {...props} />
          ) : (
            <HoverCardActionsContext.Provider value={hoverActions}>
              <ShapeNode {...props} />
            </HoverCardActionsContext.Provider>
          )}
        </ReactFlowProvider>
      </I18nProvider>
    </EuiProvider>
  );

describe('ShapeNode', () => {
  beforeEach(() => {
    mockUseIsLargeOnScreen.mockReturnValue(true);
  });

  describe.each([
    {
      type: 'circle' as const,
      level: 'group' as const,
      label: 'Facts',
      r: 80,
      count: 12,
      containerLabel: 'Facts',
      containerLevel: 'group' as const,
      containerR: 80,
      hiddenLabel: 'Facts',
      presetBorderAlpha: 0.55,
    },
    {
      type: 'diamond' as const,
      level: 'type' as const,
      label: 'Preference',
      r: 60,
      count: 294,
      containerLabel: 'Playbooks',
      containerLevel: 'type' as const,
      containerR: 60,
      hiddenLabel: 'Known issue',
      presetBorderAlpha: 0.75,
    },
  ])(
    '$type node',
    ({
      type,
      level,
      label,
      r,
      count,
      containerLabel,
      containerLevel,
      containerR,
      hiddenLabel,
      presetBorderAlpha,
    }) => {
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
        const figure = screen.getByTestId('contextDiscoveryGraphShapeFigure');
        expect(figure.closest('[aria-hidden="true"]')).not.toBeNull();
        expect(figure).toHaveStyle({ pointerEvents: 'none' });
      });

      it('gives a selected container pointer-events auto', () => {
        renderShapeNode(
          createNodeProps(
            type,
            {
              ...baseData,
              level: containerLevel,
              label: containerLabel,
              r: containerR,
              isContainer: true,
              isLabelVisible: false,
            },
            { selected: true }
          )
        );

        const figure = screen.getByTestId('contextDiscoveryGraphShapeFigure');
        expect(figure.closest('[aria-hidden="true"]')).not.toBeNull();
        expect(figure).toHaveStyle({ pointerEvents: 'auto' });
      });

      it('hides the label when isLabelVisible is false', () => {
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

        screen.getByRole('button', { name: label });
        const wrapper = screen.getByTestId('contextDiscoveryGraphShapeNode');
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

      it('uses a thick full-opacity inset border when selected', () => {
        const { result: themeResult } = renderHook(() => useEuiTheme(), { wrapper: euiWrapper });
        const { euiTheme } = themeResult.current;
        const color = GROUP_COLORS.fact(euiTheme);
        const thinBorderWidth = toScreenLength(euiTheme.border.width.thin);
        const thickBorderWidth = toScreenLength(euiTheme.border.width.thick);
        const presetBorderColor = transparentize(color, presetBorderAlpha);
        const selectedBorderColor = transparentize(color, 1);

        const { unmount } = renderShapeNode(
          createNodeProps(type, {
            ...baseData,
            level,
            label,
            r,
          })
        );

        const unselectedFigure = screen.getByTestId('contextDiscoveryGraphShapeFigure');
        const unselectedBoxShadow = window.getComputedStyle(unselectedFigure).boxShadow;
        expect(unselectedBoxShadow).toContain(`inset 0 0 0 ${thinBorderWidth}`);
        expect(unselectedBoxShadow).toContain(presetBorderColor);

        unmount();

        renderShapeNode(
          createNodeProps(
            type,
            {
              ...baseData,
              level,
              label,
              r,
            },
            { selected: true }
          )
        );

        const selectedFigure = screen.getByTestId('contextDiscoveryGraphShapeFigure');
        const selectedBoxShadow = window.getComputedStyle(selectedFigure).boxShadow;
        expect(selectedBoxShadow).toContain(`inset 0 0 0 ${thickBorderWidth}`);
        expect(selectedBoxShadow).toContain(selectedBorderColor);
        expect(selectedBoxShadow).not.toEqual(unselectedBoxShadow);
      });
    }
  );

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

  describe.each([
    {
      type: 'circle' as const,
      hoverData: {
        level: 'group' as const,
        label: 'Facts',
        r: 80,
      },
      buttonName: 'Facts',
      nodeId: 'circle-hover-node',
    },
    {
      type: 'diamond' as const,
      hoverData: {
        level: 'type' as const,
        label: 'Preference',
        count: 294,
        r: 60,
      },
      buttonName: 'Preference, 294',
      nodeId: 'diamond-hover-node',
    },
  ])('hover card on $type node', ({ type, hoverData, buttonName, nodeId }) => {
    it('reports hover to the hover card on the interactive button', () => {
      const hoverActions = createHoverActions();
      const data: DiscoveryNodeData = {
        ...baseData,
        ...hoverData,
      };
      renderShapeNode(createNodeProps(type, data, { id: nodeId }), hoverActions);

      const button = screen.getByRole('button', { name: buttonName });
      fireEvent.mouseEnter(button, { clientX: 10, clientY: 20 });
      expect(hoverActions.show).toHaveBeenCalledWith(nodeId, { x: 10, y: 20 });
      fireEvent.mouseLeave(button);
      expect(hoverActions.hide).toHaveBeenCalled();
    });

    it('reports focus to the hover card at the shape centre and links aria-describedby', async () => {
      const hoverActions = createHoverActions('hover-card-42');
      const data: DiscoveryNodeData = {
        ...baseData,
        ...hoverData,
      };
      const user = userEvent.setup();
      renderShapeNode(createNodeProps(type, data, { id: nodeId }), hoverActions);

      const button = screen.getByRole('button', { name: buttonName });
      expect(button).toHaveAttribute('aria-describedby', 'hover-card-42');

      const rect: DOMRect = {
        left: 100,
        top: 200,
        width: 40,
        height: 40,
        right: 140,
        bottom: 240,
        x: 100,
        y: 200,
        toJSON: () => ({}),
      };
      jest.spyOn(button, 'getBoundingClientRect').mockReturnValue(rect);

      await user.tab();
      expect(button).toHaveFocus();
      expect(hoverActions.showOnFocus).toHaveBeenCalledWith(nodeId, { x: 120, y: 220 });

      await user.tab();
      expect(hoverActions.hide).toHaveBeenCalled();
    });

    it('does not report hover to the hover card on a selected container shell', () => {
      const hoverActions = createHoverActions();
      const data: DiscoveryNodeData = {
        ...baseData,
        level: 'type',
        label: 'Playbooks',
        r: 60,
        isContainer: true,
        isLabelVisible: false,
      };
      const containerNodeId = `${type}-container-hover`;
      renderShapeNode(
        createNodeProps(type, data, { id: containerNodeId, selected: true }),
        hoverActions
      );

      const shell = screen.getByTestId('contextDiscoveryGraphShapeFigure');
      fireEvent.mouseEnter(shell, { clientX: 10, clientY: 20 });
      expect(hoverActions.show).not.toHaveBeenCalled();
      fireEvent.mouseLeave(shell);
      expect(hoverActions.hide).not.toHaveBeenCalled();
      expect(shell).not.toHaveAttribute('aria-describedby');
    });

    it('does not report hover to the hover card when the node is dimmed', () => {
      const hoverActions = createHoverActions();
      const data: DiscoveryNodeData = {
        ...baseData,
        ...hoverData,
        isDimmed: true,
      };
      const dimmedNodeId = `${type}-dimmed-hover`;
      renderShapeNode(createNodeProps(type, data, { id: dimmedNodeId }), hoverActions);

      const button = screen.getByRole('button', { name: buttonName });
      fireEvent.mouseEnter(button, { clientX: 10, clientY: 20 });
      expect(hoverActions.show).not.toHaveBeenCalled();
      fireEvent.mouseLeave(button);
      expect(hoverActions.hide).not.toHaveBeenCalled();
      expect(button).not.toHaveAttribute('aria-describedby');
    });
  });

  it('renders nothing for a dot node', () => {
    const label = 'backing-1:ki-42';

    renderShapeNode(
      createNodeProps('dot', {
        level: 'ki',
        groupId: 'fact',
        key: 'ki-42',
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

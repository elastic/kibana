/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { I18nProvider } from '@kbn/i18n-react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { MiniMapNodeProps, Viewport } from '@xyflow/react';
import React from 'react';
import { CAMERA_DURATION_MS } from '../../constants';
import { DiscoveryGraphMinimap, DiscoveryGraphMinimapNode } from './minimap';
import type { DiscoveryFlowNode } from './to_flow_node';

const mockUseInternalNode = jest.fn<DiscoveryFlowNode | undefined, [string]>();
const mockFlowStoreState: {
  width: number;
  height: number;
  nodes: Array<{ selected: boolean; type: string }>;
} = { width: 1280, height: 640, nodes: [] };
const mockSetCenter = jest.fn<
  Promise<boolean>,
  [number, number, { zoom: number; duration: number }]
>();
const mockGetViewport = jest.fn<Viewport, []>();

interface MockMiniMapProps {
  style?: React.CSSProperties;
  onClick?: (event: React.MouseEvent, position: { x: number; y: number }) => void;
}

let lastMiniMapProps: MockMiniMapProps | undefined;

jest.mock('@xyflow/react', () => {
  const actual = jest.requireActual('@xyflow/react');
  return {
    ...actual,
    useInternalNode: (id: string) => mockUseInternalNode(id),
    useStore: <T,>(
      selector: (state: {
        width: number;
        height: number;
        nodes: Array<{ selected: boolean; type: string }>;
      }) => T
    ) => selector(mockFlowStoreState),
    useReactFlow: () => ({
      setCenter: mockSetCenter,
      getViewport: mockGetViewport,
    }),
    Panel: ({ children }: { children?: React.ReactNode }) => <div>{children}</div>,
    MiniMap: (props: MockMiniMapProps) => {
      lastMiniMapProps = props;
      return (
        <button
          type="button"
          data-test-subj="mockDiscoveryGraphMinimap"
          onClick={(event) => props.onClick?.(event, { x: 10, y: 20 })}
        />
      );
    },
  };
});

const baseMinimapNodeProps: MiniMapNodeProps = {
  id: 'node-under-test',
  x: 100,
  y: 200,
  width: 240,
  height: 240,
  borderRadius: 0,
  className: '',
  shapeRendering: 'geometricPrecision',
  selected: false,
};

const renderMinimapNode = (props: MiniMapNodeProps = baseMinimapNodeProps) =>
  render(
    <EuiProvider>
      <svg>
        <DiscoveryGraphMinimapNode {...props} />
      </svg>
    </EuiProvider>
  );

const createInternalFlowNode = (
  overrides: Partial<DiscoveryFlowNode> & Pick<DiscoveryFlowNode, 'data' | 'type'>
): DiscoveryFlowNode => ({
  id: 'node-under-test',
  position: { x: 0, y: 0 },
  ...overrides,
});

const renderMinimap = (onUserMove: (viewport: Viewport) => void = jest.fn()) =>
  render(
    <EuiProvider>
      <I18nProvider>
        <DiscoveryGraphMinimap onUserMove={onUserMove} />
      </I18nProvider>
    </EuiProvider>
  );

const factGroupInternalNode = () =>
  createInternalFlowNode({
    type: 'circle',
    data: {
      level: 'group',
      groupId: 'fact',
      label: 'Facts',
      count: 1,
      r: 120,
      isContainer: false,
      isDimmed: false,
      isLabelVisible: true,
    },
  });

describe('DiscoveryGraphMinimapNode', () => {
  beforeEach(() => {
    mockUseInternalNode.mockReset();
    mockFlowStoreState.nodes = [];
  });

  it('renders a circle for a group node', () => {
    mockUseInternalNode.mockReturnValue(factGroupInternalNode());

    const { container } = renderMinimapNode();

    expect(container.querySelector('circle')).not.toBeNull();
    expect(container.querySelector('polygon')).toBeNull();
  });

  it('fades a group circle while a type is focused', () => {
    mockUseInternalNode.mockReturnValue(factGroupInternalNode());
    mockFlowStoreState.nodes = [];

    const { container, unmount } = renderMinimapNode();
    const unfadedFill = container.querySelector('circle')?.getAttribute('fill');
    unmount();

    mockFlowStoreState.nodes = [{ selected: true, type: 'diamond' }];
    const { container: focusedContainer } = renderMinimapNode();
    const fadedFill = focusedContainer.querySelector('circle')?.getAttribute('fill');

    expect(fadedFill).not.toBe(unfadedFill);
    expect(fadedFill).not.toBeNull();
  });

  it('renders a diamond polygon for a selected type node', () => {
    mockUseInternalNode.mockReturnValue(
      createInternalFlowNode({
        type: 'diamond',
        data: {
          level: 'type',
          groupId: 'entity',
          label: 'Query',
          count: 1,
          r: 120,
          isContainer: false,
          isDimmed: false,
          isLabelVisible: true,
        },
      })
    );

    const { container } = renderMinimapNode({ ...baseMinimapNodeProps, selected: true });

    expect(container.querySelector('polygon')?.getAttribute('points')).toBe(
      '220,200 340,320 220,440 100,320'
    );
    expect(container.querySelector('circle')).toBeNull();
  });

  it.each([
    [
      'unselected type',
      createInternalFlowNode({
        type: 'diamond',
        data: {
          level: 'type',
          groupId: 'entity',
          label: 'Query',
          count: 1,
          r: 120,
          isContainer: false,
          isDimmed: false,
          isLabelVisible: true,
        },
      }),
    ],
    [
      'knowledge document',
      createInternalFlowNode({
        type: 'dot',
        data: {
          level: 'ki',
          groupId: 'fact',
          label: 'ki-1',
          r: 120,
          dotR: 4,
          isContainer: false,
          isDimmed: false,
          isLabelVisible: true,
        },
      }),
    ],
    ['missing internal node', undefined],
  ] as const)('renders nothing for a %s', (_label, internalNode) => {
    mockUseInternalNode.mockReturnValue(internalNode);

    const { container } = renderMinimapNode();

    expect(container.querySelector('circle')).toBeNull();
    expect(container.querySelector('polygon')).toBeNull();
  });
});

describe('DiscoveryGraphMinimap', () => {
  beforeEach(() => {
    mockSetCenter.mockReset();
    mockGetViewport.mockReset();
    lastMiniMapProps = undefined;
    mockFlowStoreState.width = 1280;
    mockFlowStoreState.height = 640;
    mockSetCenter.mockResolvedValue(true);
    mockGetViewport.mockReturnValue({ x: 0, y: 0, zoom: 1 });
  });

  it.each([
    ['wide canvas', 1280, 640, 128, 64],
    ['tall canvas', 600, 900, 64, 96],
    ['unmeasured canvas', 0, 0, 128, 96],
  ] as const)(
    'sizes the minimap for a %s',
    (_label, canvasWidth, canvasHeight, expectedWidth, expectedHeight) => {
      mockFlowStoreState.width = canvasWidth;
      mockFlowStoreState.height = canvasHeight;

      renderMinimap();

      expect(lastMiniMapProps?.style).toMatchObject({
        width: expectedWidth,
        height: expectedHeight,
      });
    }
  );

  it('hides the minimap when collapsed and shows it when expanded again', async () => {
    const user = userEvent.setup();
    renderMinimap();

    expect(screen.getByTestId('mockDiscoveryGraphMinimap')).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Hide graph overview' }));

    expect(screen.queryByTestId('mockDiscoveryGraphMinimap')).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Show graph overview' }));

    expect(screen.getByTestId('mockDiscoveryGraphMinimap')).toBeInTheDocument();
  });

  it('centers on click and reports the viewport to onUserMove', async () => {
    const onUserMove = jest.fn();
    const user = userEvent.setup();
    const viewportAfterMove: Viewport = { x: 50, y: 60, zoom: 1.25 };
    mockGetViewport.mockReturnValue(viewportAfterMove);

    renderMinimap(onUserMove);

    await user.click(screen.getByTestId('mockDiscoveryGraphMinimap'));

    expect(mockSetCenter).toHaveBeenCalledWith(10, 20, {
      zoom: viewportAfterMove.zoom,
      duration: CAMERA_DURATION_MS,
    });
    await waitFor(() => {
      expect(onUserMove).toHaveBeenCalledWith(viewportAfterMove);
    });
  });
});

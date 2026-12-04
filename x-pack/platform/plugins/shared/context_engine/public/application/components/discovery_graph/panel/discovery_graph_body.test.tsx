/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import React from 'react';
import type { DiscoveryLayout, DiscoveryNode, RenderedNode } from '../types';
import type { DiscoveryGraphNotice } from './discovery_graph_notices';
import { DiscoveryGraphBody } from './discovery_graph_body';

const mockGoToFocus = jest.fn();
const mockFocusUp = jest.fn();
const mockUseDiscoveryFocus = jest.fn();
const mockUseDiscoveryKiNodes = jest.fn();
const mockDiscoveryGraphCanvas = jest.fn(
  ({
    isLoading,
    canFocusUp,
    onFocusChange,
    onFocusUp,
    notices,
    renderedNodes,
  }: {
    isLoading: boolean;
    canFocusUp: boolean;
    onFocusChange: (focus: string | undefined) => void;
    onFocusUp: () => void;
    notices: React.ReactNode;
    renderedNodes: readonly RenderedNode[];
  }) => (
    <div
      data-test-subj="mockDiscoveryGraphCanvas"
      data-loading={isLoading ? 'true' : 'false'}
      data-can-focus-up={canFocusUp ? 'true' : 'false'}
      data-rendered-count={renderedNodes.length}
    >
      <button
        type="button"
        data-test-subj="mockFocusChange"
        onClick={() => onFocusChange('node-a')}
      />
      <button type="button" data-test-subj="mockFocusUp" onClick={onFocusUp} />
      <div data-test-subj="mockCanvasNotices">{notices}</div>
    </div>
  )
);
const mockDiscoveryBreadcrumbs = jest.fn(
  ({
    layout,
    focus,
    onFocusChange,
  }: {
    layout: DiscoveryLayout;
    focus: string | undefined;
    onFocusChange: (focus: string | undefined) => void;
  }) => (
    <div
      data-test-subj="mockDiscoveryBreadcrumbs"
      data-node-count={layout.nodes.length}
      data-focus={focus ?? ''}
    >
      <button
        type="button"
        data-test-subj="mockBreadcrumbFocus"
        onClick={() => onFocusChange('bc')}
      />
    </div>
  )
);

jest.mock('../graph/canvas/graph_canvas', () => ({
  DiscoveryGraphCanvas: (props: {
    isLoading: boolean;
    canFocusUp: boolean;
    onFocusChange: (focus: string | undefined) => void;
    onFocusUp: () => void;
    notices: React.ReactNode;
    renderedNodes: readonly RenderedNode[];
  }) => mockDiscoveryGraphCanvas(props),
}));

jest.mock('./discovery_breadcrumbs', () => ({
  DiscoveryBreadcrumbs: (props: {
    layout: DiscoveryLayout;
    focus: string | undefined;
    onFocusChange: (focus: string | undefined) => void;
  }) => mockDiscoveryBreadcrumbs(props),
}));

const mockDiscoveryGraphNotices = jest.fn(({ notices }: { notices: readonly { id: string }[] }) => (
  <span data-test-subj="mockDiscoveryGraphNotices">{notices.map((n) => n.id).join(',')}</span>
));

jest.mock('./discovery_graph_notices', () => ({
  DiscoveryGraphNotices: (props: { notices: readonly { id: string }[] }) =>
    mockDiscoveryGraphNotices(props),
}));

jest.mock('./use_discovery_focus', () => ({
  useDiscoveryFocus: (...args: Parameters<typeof mockUseDiscoveryFocus>) =>
    mockUseDiscoveryFocus(...args),
}));

jest.mock('./use_discovery_ki_nodes', () => ({
  useDiscoveryKiNodes: (...args: Parameters<typeof mockUseDiscoveryKiNodes>) =>
    mockUseDiscoveryKiNodes(...args),
}));

const typeNode: DiscoveryNode = {
  id: 'type:playbook',
  level: 'type',
  key: 'playbook',
  label: 'Playbook',
  count: 2,
  parentId: 'group:facts',
  cx: 100,
  cy: 200,
  r: 50,
};

const layout: DiscoveryLayout = {
  nodes: [typeNode],
  byId: new Map([[typeNode.id, typeNode]]),
};

const emptyKiHookResult = {
  kiNodes: [],
  isPending: false,
  notices: [] as DiscoveryGraphNotice[],
};

const renderBody = (notices?: readonly DiscoveryGraphNotice[]) =>
  render(
    <I18nProvider>
      <DiscoveryGraphBody aiIndexId="sample-ki" layout={layout} notices={notices} />
    </I18nProvider>
  );

describe('DiscoveryGraphBody', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('passes layout to breadcrumbs and wires focus handlers through the canvas', () => {
    mockUseDiscoveryFocus.mockReturnValue({
      focus: undefined,
      goToFocus: mockGoToFocus,
      focusUp: mockFocusUp,
    });
    mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

    renderBody();

    expect(mockUseDiscoveryFocus).toHaveBeenCalledWith(layout);
    expect(screen.getByTestId('mockDiscoveryBreadcrumbs')).toHaveAttribute('data-node-count', '1');

    fireEvent.click(screen.getByTestId('mockFocusChange'));
    expect(mockGoToFocus).toHaveBeenCalledWith('node-a');

    fireEvent.click(screen.getByTestId('mockFocusUp'));
    expect(mockFocusUp).toHaveBeenCalled();
  });

  it('passes isLoading and merged notices to the canvas', () => {
    mockUseDiscoveryFocus.mockReturnValue({
      focus: typeNode.id,
      goToFocus: mockGoToFocus,
      focusUp: mockFocusUp,
    });
    mockUseDiscoveryKiNodes.mockReturnValue({
      kiNodes: [],
      isPending: true,
      notices: [
        {
          id: 'kiListError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphKiListError',
          title: 'err',
        },
        {
          id: 'kiListCap',
          severity: 'warning',
          'data-test-subj': 'contextDiscoveryGraphKiListCap',
          title: 'cap',
        },
      ],
    });

    renderBody();

    const canvas = screen.getByTestId('mockDiscoveryGraphCanvas');
    expect(canvas).toHaveAttribute('data-loading', 'true');
    expect(screen.getByTestId('mockDiscoveryGraphNotices')).toHaveTextContent(
      'kiListError,kiListCap'
    );
    expect(mockUseDiscoveryKiNodes).toHaveBeenCalledWith('sample-ki', layout, typeNode.id);
  });

  it('merges prop notices before ki hook notices', () => {
    mockUseDiscoveryFocus.mockReturnValue({
      focus: undefined,
      goToFocus: mockGoToFocus,
      focusUp: mockFocusUp,
    });
    mockUseDiscoveryKiNodes.mockReturnValue({
      ...emptyKiHookResult,
      notices: [
        {
          id: 'kiListError',
          severity: 'danger',
          'data-test-subj': 'contextDiscoveryGraphKiListError',
          title: 'err',
        },
        {
          id: 'kiListCap',
          severity: 'warning',
          'data-test-subj': 'contextDiscoveryGraphKiListCap',
          title: 'cap',
        },
      ],
    });

    const typesTruncatedNotice: DiscoveryGraphNotice = {
      id: 'typesTruncated',
      severity: 'warning',
      'data-test-subj': 'contextDiscoveryGraphTypeCountsTruncated',
      title: 'truncated',
    };

    renderBody([typesTruncatedNotice]);

    expect(screen.getByTestId('mockDiscoveryGraphNotices')).toHaveTextContent(
      'typesTruncated,kiListError,kiListCap'
    );
  });

  it('sets canFocusUp when focus is defined', () => {
    mockUseDiscoveryFocus.mockReturnValue({
      focus: typeNode.id,
      goToFocus: mockGoToFocus,
      focusUp: mockFocusUp,
    });
    mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

    renderBody();

    expect(screen.getByTestId('mockDiscoveryGraphCanvas')).toHaveAttribute(
      'data-can-focus-up',
      'true'
    );
  });

  it('clears canFocusUp when focus is undefined', () => {
    mockUseDiscoveryFocus.mockReturnValue({
      focus: undefined,
      goToFocus: mockGoToFocus,
      focusUp: mockFocusUp,
    });
    mockUseDiscoveryKiNodes.mockReturnValue(emptyKiHookResult);

    renderBody();

    expect(screen.getByTestId('mockDiscoveryGraphCanvas')).toHaveAttribute(
      'data-can-focus-up',
      'false'
    );
  });
});

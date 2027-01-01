/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { EuiProvider } from '@elastic/eui';
import { render, screen } from '@testing-library/react';
import React from 'react';
import {
  AI_INDEX_ID,
  makeGroupNode,
  makeKiNode,
  makeTypeNode,
  renderWithProviders,
} from '../graph/canvas/hover_card/test_utils';
import { toLayout } from '../graph/layout/pack_layout';
import { DiscoveryDetailsPanel } from './discovery_details_panel';
import type { GroupView } from './views/group_view';
import type { KiView } from './views/ki_view';
import type { RootView } from './views/root_view';
import type { TypeView } from './views/type_view';

const mockRootView = jest.fn<React.ReactElement, [React.ComponentProps<typeof RootView>]>(() => (
  <div data-test-subj="mockRootDetails" />
));
const mockGroupView = jest.fn<React.ReactElement, [React.ComponentProps<typeof GroupView>]>(
  ({ node }) => <div data-test-subj="mockGroupDetails">{node.id}</div>
);
const mockTypeView = jest.fn<React.ReactElement, [React.ComponentProps<typeof TypeView>]>(
  ({ node }) => <div data-test-subj="mockTypeDetails">{node.id}</div>
);
const mockKiView = jest.fn<React.ReactElement, [React.ComponentProps<typeof KiView>]>(() => (
  <div data-test-subj="mockKiDetails" />
));

jest.mock('./views/root_view', () => ({
  RootView: (props: React.ComponentProps<typeof RootView>) => mockRootView(props),
}));
jest.mock('./views/group_view', () => ({
  GroupView: (props: React.ComponentProps<typeof GroupView>) => mockGroupView(props),
}));
jest.mock('./views/type_view', () => ({
  TypeView: (props: React.ComponentProps<typeof TypeView>) => mockTypeView(props),
}));
jest.mock('./views/ki_view', () => ({
  KiView: (props: React.ComponentProps<typeof KiView>) => mockKiView(props),
}));

const groupNode = makeGroupNode();
const selectedKi = makeKiNode({ id: 'ki:selected' });
const typeNode = makeTypeNode();
const otherTypeNode = makeTypeNode({ id: 'type:policy', key: 'policy' });
const layout = toLayout([groupNode, typeNode, otherTypeNode]);

const onFocusChange = jest.fn();
const onKiSelect = jest.fn();
const onKiDeselect = jest.fn();

const buildPanel = ({
  focus,
  isLoading = false,
  ki,
}: {
  focus?: string;
  isLoading?: boolean;
  ki?: typeof selectedKi;
}): React.ReactElement => (
  <DiscoveryDetailsPanel
    aiIndexId={AI_INDEX_ID}
    layout={layout}
    focus={focus}
    selectedKi={ki}
    onFocusChange={onFocusChange}
    onKiSelect={onKiSelect}
    onKiDeselect={onKiDeselect}
    onNavigate={jest.fn()}
    isLoading={isLoading}
  />
);

const renderPanel = (props: Parameters<typeof buildPanel>[0]): void => {
  renderWithProviders(buildPanel(props));
};

describe('DiscoveryDetailsPanel', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it.each([
    ['no focus', undefined],
    ['a focus that is not in the layout', 'type:missing'],
  ])('shows the root view for %s', (_name, focus) => {
    renderPanel({ focus });

    expect(screen.getByTestId('mockRootDetails')).toBeInTheDocument();
  });

  it('shows the group view and forwards focus changes', () => {
    renderPanel({ focus: groupNode.id });

    expect(screen.getByTestId('mockGroupDetails')).toHaveTextContent(groupNode.id);
    mockGroupView.mock.calls[0][0].onFocusChange(typeNode.id);
    expect(onFocusChange).toHaveBeenCalledWith(typeNode.id);
  });

  it('shows the type view when a type node is focused', () => {
    renderPanel({ focus: typeNode.id });

    expect(screen.getByTestId('mockTypeDetails')).toHaveTextContent(typeNode.id);
  });

  it('shows the KI view when a KI is selected and wires close to onKiDeselect', () => {
    renderPanel({ focus: typeNode.id, ki: selectedKi });

    expect(screen.getByTestId('mockKiDetails')).toBeInTheDocument();
    expect(screen.queryByTestId('mockTypeDetails')).not.toBeInTheDocument();
    mockKiView.mock.calls[0][0].onClose();
    expect(onKiDeselect).toHaveBeenCalledTimes(1);
  });

  it('shows the KI view while the graph is loading', () => {
    renderPanel({ focus: typeNode.id, ki: selectedKi, isLoading: true });

    expect(screen.getByTestId('mockKiDetails')).toBeInTheDocument();
    expect(
      screen.queryByTestId('contextDiscoveryGraphDetailsPanelSkeleton')
    ).not.toBeInTheDocument();
  });

  it('mounts a new scroll container when the focused node changes, so it starts at the top', () => {
    const { rerender } = render(buildPanel({ focus: typeNode.id }), { wrapper: EuiProvider });
    const scrollPanel = screen.getByTestId('mockTypeDetails').parentElement;

    rerender(buildPanel({ focus: otherTypeNode.id }));

    expect(screen.getByTestId('mockTypeDetails').parentElement).not.toBe(scrollPanel);
  });

  it('shows the skeleton while loading and does not render level details', () => {
    renderPanel({ focus: typeNode.id, isLoading: true });

    expect(screen.getByTestId('contextDiscoveryGraphDetailsPanelSkeleton')).toBeInTheDocument();
    expect(screen.queryByTestId('mockTypeDetails')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mockGroupDetails')).not.toBeInTheDocument();
    expect(screen.queryByTestId('mockRootDetails')).not.toBeInTheDocument();
  });
});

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
  makeTypeNode,
  renderWithProviders,
} from '../graph/canvas/hover_card/test_utils';
import { toLayout } from '../graph/layout/pack_layout';
import { DiscoveryDetailsPanel } from './discovery_details_panel';
import type { GroupView } from './views/group_view';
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

jest.mock('./views/root_view', () => ({
  RootView: (props: React.ComponentProps<typeof RootView>) => mockRootView(props),
}));
jest.mock('./views/group_view', () => ({
  GroupView: (props: React.ComponentProps<typeof GroupView>) => mockGroupView(props),
}));
jest.mock('./views/type_view', () => ({
  TypeView: (props: React.ComponentProps<typeof TypeView>) => mockTypeView(props),
}));

const groupNode = makeGroupNode();
const typeNode = makeTypeNode();
const otherTypeNode = makeTypeNode({ id: 'type:policy', key: 'policy' });
const layout = toLayout([groupNode, typeNode, otherTypeNode]);

const onFocusChange = jest.fn();
const onKiSelect = jest.fn();

const buildPanel = ({
  focus,
  isLoading = false,
}: {
  focus?: string;
  isLoading?: boolean;
}): React.ReactElement => (
  <DiscoveryDetailsPanel
    aiIndexId={AI_INDEX_ID}
    layout={layout}
    focus={focus}
    onFocusChange={onFocusChange}
    onKiSelect={onKiSelect}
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

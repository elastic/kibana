/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { screen } from '@testing-library/react';
import React from 'react';
import {
  AI_INDEX_ID,
  makeGroupNode,
  makeTypeNode,
  renderWithProviders,
} from '../graph/canvas/hover_card/test_utils';
import { toLayout } from '../graph/layout/pack_layout';
import { DiscoveryDetailsPanel } from './discovery_details_panel';
import type { GroupDetails } from './group_details';
import type { RootDetails } from './root_details';
import type { TypeDetails } from './type_details';

const mockRootDetails = jest.fn<React.ReactElement, [React.ComponentProps<typeof RootDetails>]>(
  () => <div data-test-subj="mockRootDetails" />
);
const mockGroupDetails = jest.fn<React.ReactElement, [React.ComponentProps<typeof GroupDetails>]>(
  ({ node }) => <div data-test-subj="mockGroupDetails">{node.id}</div>
);
const mockTypeDetails = jest.fn<React.ReactElement, [React.ComponentProps<typeof TypeDetails>]>(
  ({ node }) => <div data-test-subj="mockTypeDetails">{node.id}</div>
);

jest.mock('./root_details', () => ({
  RootDetails: (props: React.ComponentProps<typeof RootDetails>) => mockRootDetails(props),
}));
jest.mock('./group_details', () => ({
  GroupDetails: (props: React.ComponentProps<typeof GroupDetails>) => mockGroupDetails(props),
}));
jest.mock('./type_details', () => ({
  TypeDetails: (props: React.ComponentProps<typeof TypeDetails>) => mockTypeDetails(props),
}));

const groupNode = makeGroupNode();
const typeNode = makeTypeNode();
const layout = toLayout([groupNode, typeNode]);

const onFocusChange = jest.fn();

const renderPanel = ({ focus }: { focus?: string }): void => {
  renderWithProviders(
    <DiscoveryDetailsPanel
      aiIndexId={AI_INDEX_ID}
      layout={layout}
      focus={focus}
      onFocusChange={onFocusChange}
    />
  );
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
    mockGroupDetails.mock.calls[0][0].onFocusChange(typeNode.id);
    expect(onFocusChange).toHaveBeenCalledWith(typeNode.id);
  });

  it('shows the type view when a type node is focused', () => {
    renderPanel({ focus: typeNode.id });

    expect(screen.getByTestId('mockTypeDetails')).toHaveTextContent(typeNode.id);
  });
});

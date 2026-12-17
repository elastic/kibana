/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import { toLayout } from '../../layout/pack_layout';
import type { DiscoveryFlowNode, DiscoveryNodeData } from '../to_flow_node';
import {
  getParentLabel,
  HoverCardActionsContext,
  useHoverCardFlowHandlers,
  useHoverCardFocusHandlers,
} from './hover_card_context';
import { makeDomRect, makeGroupNode, makeTypeNode } from './test_utils';

const nodeData = (overrides: Partial<DiscoveryNodeData> = {}): DiscoveryNodeData => ({
  level: 'type',
  groupId: 'fact',
  label: 'Playbook',
  r: 24,
  isContainer: false,
  isDimmed: false,
  isLabelVisible: true,
  ...overrides,
});

const actions = {
  show: jest.fn(),
  showOnFocus: jest.fn(),
  hide: jest.fn(),
  cardId: 'card-id',
};

const FlowProbe = ({ data }: { data: DiscoveryNodeData }) => {
  const { onNodeMouseEnter, onNodeMouseLeave } = useHoverCardFlowHandlers();
  const node: DiscoveryFlowNode = {
    id: 'node-id',
    type: 'diamond',
    position: { x: 0, y: 0 },
    data,
  };
  return (
    <div
      data-test-subj="flowProbe"
      onMouseEnter={(event) => onNodeMouseEnter(event, node)}
      onMouseLeave={(event) => onNodeMouseLeave(event, node)}
    />
  );
};

const FocusProbe = ({ data }: { data: DiscoveryNodeData }) => (
  <button
    type="button"
    data-test-subj="focusProbe"
    {...useHoverCardFocusHandlers('node-id', data)}
  />
);

const renderWithActions = (ui: React.ReactElement) =>
  render(<HoverCardActionsContext.Provider value={actions}>{ui}</HoverCardActionsContext.Provider>);

describe('useHoverCardFlowHandlers', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the card at the pointer on enter and hides it on leave', () => {
    renderWithActions(<FlowProbe data={nodeData()} />);
    const probe = screen.getByTestId('flowProbe');

    fireEvent.mouseEnter(probe, { clientX: 15, clientY: 25 });
    expect(actions.show).toHaveBeenCalledWith('node-id', { x: 15, y: 25 });

    fireEvent.mouseLeave(probe);
    expect(actions.hide).toHaveBeenCalled();
  });

  it.each([{ isContainer: true }, { isDimmed: true }])('does not show a card for %p', (state) => {
    renderWithActions(<FlowProbe data={nodeData(state)} />);

    fireEvent.mouseEnter(screen.getByTestId('flowProbe'));

    expect(actions.show).not.toHaveBeenCalled();
  });
});

describe('useHoverCardFocusHandlers', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the card at the shape centre on focus and hides it on blur', () => {
    renderWithActions(<FocusProbe data={nodeData()} />);
    const probe = screen.getByTestId('focusProbe');
    jest.spyOn(probe, 'getBoundingClientRect').mockReturnValue(makeDomRect(20, 30));

    fireEvent.focus(probe);
    expect(actions.showOnFocus).toHaveBeenCalledWith('node-id', { x: 10, y: 15 });
    expect(probe).toHaveAttribute('aria-describedby', 'card-id');

    fireEvent.blur(probe);
    expect(actions.hide).toHaveBeenCalled();
  });

  it.each([{ isContainer: true }, { isDimmed: true }])('sets no handlers for %p', (state) => {
    renderWithActions(<FocusProbe data={nodeData(state)} />);
    const probe = screen.getByTestId('focusProbe');

    fireEvent.focus(probe);

    expect(actions.showOnFocus).not.toHaveBeenCalled();
    expect(probe).not.toHaveAttribute('aria-describedby');
  });
});

describe('getParentLabel', () => {
  const groupNode = makeGroupNode();
  const typeNode = makeTypeNode();
  const layout = toLayout([groupNode, typeNode]);

  it('returns the parent label', () => {
    expect(getParentLabel(layout, typeNode)).toBe(groupNode.label);
  });

  it('returns undefined for top-level nodes', () => {
    expect(getParentLabel(layout, groupNode)).toBeUndefined();
  });
});

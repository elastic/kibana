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
  HoverCardActiveNodeContext,
  useHoverCardErrorNotice,
  useHoverCardFlowHandlers,
  useHoverCardFocusHandlers,
} from './hover_card_context';
import { makeGroupNode, makeTypeNode } from './test_utils';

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
  setNotices: jest.fn(),
  cardId: 'card-id',
};

const FlowProbe = ({ data, selected }: { data: DiscoveryNodeData; selected?: boolean }) => {
  const { onNodeMouseEnter, onNodeMouseLeave } = useHoverCardFlowHandlers();
  const node: DiscoveryFlowNode = {
    id: 'node-id',
    type: 'diamond',
    position: { x: 0, y: 0 },
    data,
    selected,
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

const renderWithActions = (ui: React.ReactElement, activeNodeId?: string) =>
  render(
    <HoverCardActionsContext.Provider value={actions}>
      <HoverCardActiveNodeContext.Provider value={activeNodeId}>
        {ui}
      </HoverCardActiveNodeContext.Provider>
    </HoverCardActionsContext.Provider>
  );

describe('useHoverCardFlowHandlers', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the card anchored to the shape on enter and hides it on leave', () => {
    renderWithActions(<FlowProbe data={nodeData()} />);
    const probe = screen.getByTestId('flowProbe');

    fireEvent.mouseEnter(probe);
    expect(actions.show).toHaveBeenCalledWith('node-id', probe);

    fireEvent.mouseLeave(probe);
    expect(actions.hide).toHaveBeenCalled();
  });

  it.each([{ isContainer: true }, { isDimmed: true }])('does not show a card for %p', (state) => {
    renderWithActions(<FlowProbe data={nodeData(state)} />);

    fireEvent.mouseEnter(screen.getByTestId('flowProbe'));

    expect(actions.show).not.toHaveBeenCalled();
  });

  it('shows the card for a dimmed KI dot when not selected', () => {
    renderWithActions(<FlowProbe data={nodeData({ level: 'ki', isDimmed: true })} />);
    const probe = screen.getByTestId('flowProbe');

    fireEvent.mouseEnter(probe);

    expect(actions.show).toHaveBeenCalledWith('node-id', probe);
  });

  it('does not show the card for a selected KI dot', () => {
    renderWithActions(<FlowProbe data={nodeData({ level: 'ki' })} selected />);

    fireEvent.mouseEnter(screen.getByTestId('flowProbe'));

    expect(actions.show).not.toHaveBeenCalled();
  });
});

const ErrorNoticeProbe = ({ error }: { error: Error | undefined }) => {
  useHoverCardErrorNotice('Unable to load', error);
  return <div data-test-subj="errorNoticeProbe" />;
};

describe('useHoverCardErrorNotice', () => {
  beforeEach(() => jest.clearAllMocks());

  it('calls setNotices with a danger notice carrying the server error body', () => {
    const error = Object.assign(new Error('generic'), { body: { message: 'server says no' } });
    renderWithActions(<ErrorNoticeProbe error={error} />);

    expect(actions.setNotices).toHaveBeenCalledWith([
      expect.objectContaining({
        severity: 'danger',
        title: 'Unable to load',
        body: 'server says no',
      }),
    ]);
  });

  it('clears the notices on unmount', () => {
    const error = new Error('fail');
    const view = renderWithActions(<ErrorNoticeProbe error={error} />);

    view.unmount();

    expect(actions.setNotices).toHaveBeenLastCalledWith([]);
  });

  it('does not call setNotices when error is undefined', () => {
    renderWithActions(<ErrorNoticeProbe error={undefined} />);

    expect(actions.setNotices).not.toHaveBeenCalled();
  });
});

describe('useHoverCardFocusHandlers', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the card anchored to the shape on focus and hides it on blur', () => {
    renderWithActions(<FocusProbe data={nodeData()} />);
    const probe = screen.getByTestId('focusProbe');

    fireEvent.focus(probe);
    expect(actions.showOnFocus).toHaveBeenCalledWith('node-id', probe);

    fireEvent.blur(probe);
    expect(actions.hide).toHaveBeenCalled();
  });

  it('describes the shape by the card while its own card is open', () => {
    renderWithActions(<FocusProbe data={nodeData()} />, 'node-id');

    expect(screen.getByTestId('focusProbe')).toHaveAttribute('aria-describedby', 'card-id');
  });

  it.each([undefined, 'other-node-id'])(
    'does not describe the shape by the card when the open card is %p',
    (activeNodeId) => {
      renderWithActions(<FocusProbe data={nodeData()} />, activeNodeId);

      expect(screen.getByTestId('focusProbe')).not.toHaveAttribute('aria-describedby');
    }
  );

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

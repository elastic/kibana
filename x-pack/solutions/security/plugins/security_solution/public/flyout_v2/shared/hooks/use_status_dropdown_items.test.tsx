/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { renderHook } from '@testing-library/react';
import type { EuiContextMenuPanelItemDescriptor } from '@elastic/eui';
import type { StatusDropdownOption } from './use_status_dropdown_items';
import { useStatusDropdownItems } from './use_status_dropdown_items';

const OPTIONS: readonly StatusDropdownOption[] = [
  { status: 'open', actionIds: ['open-id'], label: 'Open', color: 'primary' },
  { status: 'acknowledged', actionIds: ['ack-id'], label: 'Acknowledged', color: 'warning' },
  { status: 'closed', actionIds: ['reason-id', 'closed-id'], label: 'Closed', color: 'default' },
];

const openAction = { key: 'open-id', name: 'Mark as open', onClick: jest.fn() };
const ackAction = { key: 'ack-id', name: 'Mark as acknowledged', onClick: jest.fn() };
const closedAction = { key: 'closed-id', name: 'Mark as closed', onClick: jest.fn() };
const customAction = { key: 'custom', name: 'Custom item', onClick: jest.fn() };

const render = (
  currentStatus: string,
  items: EuiContextMenuPanelItemDescriptor[],
  closePopover = jest.fn()
) =>
  renderHook(() =>
    useStatusDropdownItems({
      options: OPTIONS,
      currentStatus,
      items,
      closePopover,
      testIdPrefix: 'x',
    })
  ).result.current;

describe('useStatusDropdownItems', () => {
  it('is empty without action items, so there is nothing to pick', () => {
    expect(render('open', [])).toEqual([]);
  });

  it('lists every status in the order of the options', () => {
    const result = render('open', [ackAction, closedAction]);

    expect(result.map(({ key }) => key)).toEqual(['open-id', 'ack-id', 'closed-id']);
  });

  it('marks the current status with a check, and the others with an empty icon', () => {
    const result = render('acknowledged', [openAction, closedAction]);

    expect(result.map(({ icon }) => icon)).toEqual(['empty', 'check', 'empty']);
    expect(result[1]['aria-current']).toBe(true);
  });

  it('closes the popover when the current status is clicked', () => {
    const closePopover = jest.fn();
    const result = render('open', [ackAction, closedAction], closePopover);

    result[0].onClick?.({} as never);

    expect(closePopover).toHaveBeenCalledTimes(1);
  });

  it('keeps the action of the other statuses, so picking one runs it', () => {
    const result = render('open', [ackAction, closedAction]);

    expect(result[1].onClick).toBe(ackAction.onClick);
    expect(result[2].onClick).toBe(closedAction.onClick);
  });

  it('uses the first action found for a status that has several', () => {
    const reasonAction = { key: 'reason-id', name: 'Mark as closed', panel: 'REASON_PANEL' };
    const result = render('open', [ackAction, reasonAction, closedAction]);

    expect(result[2].panel).toBe('REASON_PANEL');
  });

  it('leaves out a status that has no action', () => {
    const result = render('open', [ackAction]);

    expect(result.map(({ key }) => key)).toEqual(['open-id', 'ack-id']);
  });

  it('keeps items that do not set a status, after the statuses', () => {
    const result = render('open', [customAction, ackAction]);

    expect(result.map(({ key }) => key)).toEqual(['open-id', 'ack-id', 'custom']);
    expect(result[2]).toBe(customAction);
  });
});

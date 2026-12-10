/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { MouseEvent } from 'react';
import type { EuiContextMenuPanelItemDescriptor } from '@elastic/eui';
import { wrapActionTelemetry } from './wrap_action_telemetry';
import { FLYOUT_ACTION } from '../../../../common/lib/telemetry/events/flyout_v2/types';

const event = {} as MouseEvent<Element>;

// `EuiContextMenuPanelItemDescriptor` is a union whose separator member types `onClick` for an
// `<hr>`, so call it through the same cast `wrapActionTelemetry` uses.
const click = (item: EuiContextMenuPanelItemDescriptor) =>
  (item.onClick as ((e: MouseEvent<Element>) => void) | undefined)?.(event);

describe('wrapActionTelemetry', () => {
  const reportActionClicked = jest.fn();

  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('reports the action and then calls the original onClick', () => {
    const calls: string[] = [];
    reportActionClicked.mockImplementation(() => calls.push('report'));
    const onClick = jest.fn(() => calls.push('click'));

    const [item] = wrapActionTelemetry<EuiContextMenuPanelItemDescriptor>(
      [{ key: 'add-to-case', name: 'Add to case', onClick }],
      { 'add-to-case': FLYOUT_ACTION.ADD_TO_CASE },
      reportActionClicked
    );
    click(item);

    expect(reportActionClicked).toHaveBeenCalledWith({
      flyoutType: 'document',
      action: FLYOUT_ACTION.ADD_TO_CASE,
    });
    expect(onClick).toHaveBeenCalledWith(event);
    expect(calls).toEqual(['report', 'click']);
  });

  it('uses the provided flyout type', () => {
    const [item] = wrapActionTelemetry(
      [{ key: 'add-to-case', name: 'Add to case', onClick: jest.fn() }],
      { 'add-to-case': FLYOUT_ACTION.ADD_TO_CASE },
      reportActionClicked,
      'attack'
    );
    click(item);

    expect(reportActionClicked).toHaveBeenCalledWith({
      flyoutType: 'attack',
      action: FLYOUT_ACTION.ADD_TO_CASE,
    });
  });

  it('reports panel-navigation items that have no onClick of their own, keeping the panel', () => {
    const [item] = wrapActionTelemetry<EuiContextMenuPanelItemDescriptor>(
      [{ key: 'close', name: 'Mark as closed', panel: 1 }],
      { close: FLYOUT_ACTION.STATUS_OPEN },
      reportActionClicked
    );

    expect(item.panel).toBe(1);
    expect(() => click(item)).not.toThrow();
    expect(reportActionClicked).toHaveBeenCalledWith({
      flyoutType: 'document',
      action: FLYOUT_ACTION.STATUS_OPEN,
    });
  });

  it.each<[string, EuiContextMenuPanelItemDescriptor]>([
    ['an unknown key', { key: 'unknown', name: 'Unknown', onClick: jest.fn() }],
    ['a non-string key', { name: 'No key', onClick: jest.fn() }],
    ['an item with neither onClick nor panel', { key: 'add-to-case', name: 'Separator' }],
  ])('returns %s unchanged', (_, original) => {
    const [item] = wrapActionTelemetry(
      [original],
      { 'add-to-case': FLYOUT_ACTION.ADD_TO_CASE },
      reportActionClicked
    );

    expect(item).toBe(original);
  });
});

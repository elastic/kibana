/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { BehaviorSubject } from 'rxjs';

import {
  DEFAULT_TIME_SLIDER_STATE,
  OPTIONS_LIST_CONTROL,
  TIME_SLIDER_CONTROL,
} from '@kbn/controls-constants';

import { createTimeSliderAction } from './create_time_slider_action';

const buildDashboardApi = (children: { [uuid: string]: { type: string } } = {}) => ({
  children$: new BehaviorSubject(children),
  addNewPanel: jest.fn(),
  removePanel: jest.fn(),
  replacePanel: jest.fn(),
  getChildApi: jest.fn(),
  addPinnedPanel: jest.fn(),
  pinPanel: jest.fn(),
  unpinPanel: jest.fn(),
  panelIsPinned: jest.fn(),
});

describe('createTimeSliderAction', () => {
  const action = createTimeSliderAction();

  test('is not compatible with a parent that cannot pin panels', async () => {
    const { addPinnedPanel, ...cannotPin } = buildDashboardApi();
    expect(await action.isCompatible?.({ embeddable: cannotPin })).toBe(false);
  });

  test('is enabled when the dashboard has no time slider', () => {
    const embeddable = buildDashboardApi({ control1: { type: OPTIONS_LIST_CONTROL } });

    expect(action.isDisabled?.({ embeddable })).toBe(false);
    expect(action.getDisplayNameTooltip?.({ embeddable })).toBe(
      'Add a time slider control to your dashboard.'
    );
  });

  test('is disabled when the dashboard already has a time slider', () => {
    const embeddable = buildDashboardApi({
      control1: { type: OPTIONS_LIST_CONTROL },
      control2: { type: TIME_SLIDER_CONTROL },
    });

    expect(action.isDisabled?.({ embeddable })).toBe(true);
    expect(action.getDisplayNameTooltip?.({ embeddable })).toBe(
      'You can only add one time slider control per dashboard.'
    );
  });

  test('notifies that the disabled state may have changed when the children change', () => {
    const embeddable = buildDashboardApi();
    const onChange = jest.fn();
    // the subject emits on subscribe, so only count what comes after
    const subscription = action
      .getDisabledStateChangesSubject?.({ embeddable })
      ?.subscribe(onChange);
    onChange.mockClear();

    embeddable.children$.next({ control1: { type: TIME_SLIDER_CONTROL } });

    expect(onChange).toHaveBeenCalledTimes(1);
    expect(action.isDisabled?.({ embeddable })).toBe(true);
    subscription?.unsubscribe();
  });

  test('adds the time slider as a pinned panel', async () => {
    const embeddable = buildDashboardApi();

    await action.execute({ embeddable });

    expect(embeddable.addPinnedPanel).toHaveBeenCalledWith({
      panelType: TIME_SLIDER_CONTROL,
      serializedState: { ...DEFAULT_TIME_SLIDER_STATE, grow: true, width: 'large' },
    });
    expect(embeddable.addNewPanel).not.toHaveBeenCalled();
  });
});

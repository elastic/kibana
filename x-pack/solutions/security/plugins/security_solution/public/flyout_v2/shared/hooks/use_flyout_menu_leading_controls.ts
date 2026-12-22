/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useSyncExternalStore } from 'react';
import { getFlyoutManagerStore } from '@elastic/eui';
import { useFlyoutSessionContext } from '../../session_context';

/**
 * EUI only adds the history popover next to the Back button from this many history items on
 * (`MIN_HISTORY_ITEMS` in EUI, which it does not export).
 */
const MIN_HISTORY_ITEMS_FOR_HISTORY_MENU = 2;

export interface FlyoutMenuLeadingControls {
  /** The Back button is shown at the start of the flyout's menu bar. */
  hasBackButton: boolean;
  /** The history popover is shown next to the Back button. */
  hasHistoryMenu: boolean;
}

const subscribe = (listener: () => void): (() => void) =>
  getFlyoutManagerStore().subscribe(listener);
const getHistoryItemCount = (): number => getFlyoutManagerStore().historyItems.length;

/**
 * Which of EUI's own controls occupy the start of the menu bar of the current flyout: the Back
 * button once the flyout has history, plus the history popover from two history items on. Child
 * flyouts never show them. Lets content pinned to the start of the menu bar sit next to them
 * instead of on top of them.
 */
export const useFlyoutMenuLeadingControls = (): FlyoutMenuLeadingControls => {
  const { isChildFlyout } = useFlyoutSessionContext();
  const historyItemCount = useSyncExternalStore(
    subscribe,
    getHistoryItemCount,
    getHistoryItemCount
  );

  return {
    hasBackButton: !isChildFlyout && historyItemCount > 0,
    hasHistoryMenu: !isChildFlyout && historyItemCount >= MIN_HISTORY_ITEMS_FOR_HISTORY_MENU,
  };
};

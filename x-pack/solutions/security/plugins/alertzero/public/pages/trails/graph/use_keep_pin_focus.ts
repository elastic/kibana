/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useEffect, useRef } from 'react';
import type React from 'react';
import { getGroupBaseId } from './trail_pin';

const ROW_PIN_BUTTON_SELECTOR = '[data-test-subj^="trailAlertPin-"]';
const ROW_PIN_BUTTON_PREFIX = 'trailAlertPin-';
const CHIP_UNPIN_SELECTOR = '[data-test-subj="trailPinChipUnpin"]';
const NODE_SELECTOR = '.react-flow__node';

/** How long to wait for the card of the new pin to be drawn before giving up. */
const FOCUS_TIMEOUT_MS = 2000;

interface PendingFocus {
  alertId: string;
  /** The pin button that was activated, when it was a row's. */
  origin?: HTMLElement;
  /** The id of the card the button was in; the new button is preferred in the card of the same group. */
  cardId?: string;
  /** The pin buttons of the alert at the time of the click: none of them is the new one. */
  previous: ReadonlySet<HTMLElement>;
}

const getPinButtons = (container: HTMLElement, alertId: string): HTMLElement[] =>
  [...container.querySelectorAll<HTMLElement>(ROW_PIN_BUTTON_SELECTOR)].filter(
    (button) => button.getAttribute('data-test-subj') === `${ROW_PIN_BUTTON_PREFIX}${alertId}`
  );

const getPendingFocus = (
  container: HTMLElement,
  target: EventTarget,
  pinnedAlertId: string | undefined
): PendingFocus | undefined => {
  if (!(target instanceof Element)) return undefined;

  const rowButton = target.closest<HTMLElement>(ROW_PIN_BUTTON_SELECTOR);
  if (rowButton) {
    const alertId = rowButton.getAttribute('data-test-subj')?.slice(ROW_PIN_BUTTON_PREFIX.length);
    if (alertId === undefined || alertId === '') return undefined;
    return {
      alertId,
      origin: rowButton,
      cardId: rowButton.closest<HTMLElement>(NODE_SELECTOR)?.getAttribute('data-id') ?? undefined,
      previous: new Set(getPinButtons(container, alertId)),
    };
  }

  // The chip's unpin button goes away with the chip: the alert's own row button takes the focus.
  if (pinnedAlertId !== undefined && target.closest(CHIP_UNPIN_SELECTOR)) {
    return { alertId: pinnedAlertId, previous: new Set(getPinButtons(container, pinnedAlertId)) };
  }
  return undefined;
};

/** The pin button of the alert that was not there at the click, in the card of the clicked group first. */
const findNewPinButton = (
  container: HTMLElement,
  { alertId, cardId, previous }: PendingFocus
): HTMLElement | undefined => {
  const buttons = getPinButtons(container, alertId).filter((button) => !previous.has(button));
  if (cardId === undefined) return buttons[0];

  const baseId = getGroupBaseId(cardId);
  const inSameGroup = buttons.find((button) => {
    const nodeId = button.closest(NODE_SELECTOR)?.getAttribute('data-id');
    return nodeId !== null && nodeId !== undefined && getGroupBaseId(nodeId) === baseId;
  });
  return inSameGroup ?? buttons[0];
};

/**
 * Keeps the keyboard focus on an alert's pin button when pinning or unpinning moves its row into
 * another card (or back): the button that had the focus unmounts and the focus would fall to the
 * page. Spread the returned handler on the element around the graph. It notes the pin control that
 * was activated (a click, or Enter or Space on it); once the pinned alert changes, the new pin
 * button of the same alert gets the focus as soon as it is drawn. A pin that changes any other way
 * (the URL, a poll) moves no focus.
 */
export const useKeepPinFocus = (
  containerRef: React.RefObject<HTMLElement | null>,
  pinnedAlertId: string | undefined
): { onClickCapture: (event: React.MouseEvent) => void } => {
  const pendingRef = useRef<PendingFocus | undefined>(undefined);

  const onClickCapture = useCallback(
    (event: React.MouseEvent) => {
      const container = containerRef.current;
      pendingRef.current = container
        ? getPendingFocus(container, event.target, pinnedAlertId)
        : undefined;
    },
    [containerRef, pinnedAlertId]
  );

  useEffect(() => {
    const pending = pendingRef.current;
    const container = containerRef.current;
    // A change of the pin that no pin control asked for is left alone.
    if (!pending || !container) return undefined;
    pendingRef.current = undefined;

    let stop = () => {};
    // True once there is nothing more to wait for.
    const tryFocus = (): boolean => {
      const button = findNewPinButton(container, pending);
      if (!button) return false;
      // The button that was activated is still drawn: the focus was not lost, there is nothing to restore.
      if (pending.origin?.isConnected) return true;
      // Only a lost focus (it fell to the page) is restored; one the user already moved is left alone.
      const { activeElement } = document;
      if (activeElement !== null && activeElement !== document.body) return true;
      button.focus();
      // React Flow keeps a new node hidden until it has measured it, and a hidden button takes no
      // focus: keep waiting for it to be shown.
      return document.activeElement === button;
    };

    if (!tryFocus()) {
      // The cards are drawn a moment after the pin changes: wait for the new one to appear and be shown.
      const observer = new MutationObserver(() => {
        if (tryFocus()) stop();
      });
      const timeout = setTimeout(() => stop(), FOCUS_TIMEOUT_MS);
      stop = () => {
        observer.disconnect();
        clearTimeout(timeout);
      };
      observer.observe(container, {
        childList: true,
        subtree: true,
        attributes: true,
        attributeFilter: ['style', 'class'],
      });
    }
    return () => stop();
  }, [containerRef, pinnedAlertId]);

  return { onClickCapture };
};

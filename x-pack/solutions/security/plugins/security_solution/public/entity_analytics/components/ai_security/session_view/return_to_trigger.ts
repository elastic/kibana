/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

const INTERACTIVE_CONTROL = 'a[href], button, input, select, textarea, [contenteditable="true"]';

/** Keep the initiating control focused when a child closes and the flyout manager parks focus. */
export const returnToTrigger = (
  child: { onClose: Promise<void> } | undefined,
  trigger: HTMLElement
): void => {
  void child?.onClose.then(() => {
    // Allow EUI to complete its own focus restoration before supplying the fallback.
    window.setTimeout(() => {
      if (trigger.isConnected && !document.activeElement?.closest(INTERACTIVE_CONTROL)) {
        trigger.focus({ preventScroll: true });
      }
    }, 100);
  });
};

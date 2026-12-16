/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Logger } from '@kbn/core/server';

export interface StartupWindow {
  isOpen(): boolean;
  closeAfter(delayMs: number): void;
  stop(): void;
}

/**
 * Returns a window that is open until `delayMs` after the first `closeAfter()` call, and never
 * reopens.
 */
export function createStartupWindow(logger: Logger): StartupWindow {
  let open = true;
  let timer: NodeJS.Timeout | undefined;

  return {
    isOpen() {
      return open;
    },
    closeAfter(delayMs: number) {
      if (timer || !open) {
        return;
      }
      timer = setTimeout(() => {
        open = false;
      }, delayMs);
    },
    stop() {
      clearTimeout(timer);
      open = false;
    },
  };
}

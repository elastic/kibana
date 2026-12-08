/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import { createStartupWindow } from './startup_window';

const DELAY_MS = 30_000;

describe('createStartupWindow', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  function createWindow() {
    return createStartupWindow(loggingSystemMock.createLogger());
  }

  test('is open until closeAfter is called', () => {
    const startupWindow = createWindow();

    jest.advanceTimersByTime(DELAY_MS * 10);

    expect(startupWindow.isOpen()).toBe(true);
  });

  test('closes once the delay has passed after closeAfter is called', () => {
    const startupWindow = createWindow();

    startupWindow.closeAfter(DELAY_MS);
    jest.advanceTimersByTime(DELAY_MS - 1);
    expect(startupWindow.isOpen()).toBe(true);

    jest.advanceTimersByTime(1);
    expect(startupWindow.isOpen()).toBe(false);
  });

  test('ignores later closeAfter calls', () => {
    const startupWindow = createWindow();

    startupWindow.closeAfter(DELAY_MS);
    jest.advanceTimersByTime(DELAY_MS / 2);
    startupWindow.closeAfter(DELAY_MS);
    jest.advanceTimersByTime(DELAY_MS / 2);

    expect(startupWindow.isOpen()).toBe(false);
  });

  test('does not reopen after closing', () => {
    const startupWindow = createWindow();

    startupWindow.closeAfter(DELAY_MS);
    jest.advanceTimersByTime(DELAY_MS);
    startupWindow.closeAfter(DELAY_MS);

    expect(startupWindow.isOpen()).toBe(false);
  });

  test('stop closes the window and cancels the pending close', () => {
    const startupWindow = createWindow();

    startupWindow.closeAfter(DELAY_MS);
    startupWindow.stop();

    expect(startupWindow.isOpen()).toBe(false);
    expect(jest.getTimerCount()).toBe(0);
  });
});

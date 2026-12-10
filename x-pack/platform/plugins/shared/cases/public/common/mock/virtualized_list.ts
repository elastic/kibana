/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

interface VirtualizedListLayout {
  viewportHeight?: number;
  rowHeight?: number;
}

/**
 * Gives elements a size in jsdom, where every size is 0, so a virtualized list mounts rows.
 * Returns a function that removes the mock.
 */
export const mockVirtualizedListLayout = ({
  viewportHeight = 400,
  rowHeight = 50,
}: VirtualizedListLayout = {}): (() => void) => {
  // The virtualizer reads clientHeight from the scroll container and offsetHeight from each row.
  const viewportSpy = jest
    .spyOn(HTMLElement.prototype, 'clientHeight', 'get')
    .mockReturnValue(viewportHeight);
  const rowSpy = jest
    .spyOn(HTMLElement.prototype, 'offsetHeight', 'get')
    .mockReturnValue(rowHeight);

  return () => {
    viewportSpy.mockRestore();
    rowSpy.mockRestore();
  };
};

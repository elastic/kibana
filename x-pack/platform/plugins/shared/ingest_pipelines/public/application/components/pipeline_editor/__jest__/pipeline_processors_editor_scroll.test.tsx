/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, fireEvent, screen, waitFor, within } from '@testing-library/react';
import { APP_MAIN_SCROLL_CONTAINER_ID } from '@kbn/core-chrome-layout-constants';
import type { Processor } from '../../../../../common/types';
import { setup, setupEnvironment } from './pipeline_processors_editor.helpers';

const PROCESSOR_COUNT = 50;
const ON_FAILURE_PROCESSOR_COUNT = 40;
const VIEWPORT_HEIGHT = 600;
// Each processor row is about 57px tall, so the global on-failure tree starts below the main
// tree and its last processor is far past the rows the list renders up front.
const ON_FAILURE_TREE_TOP = 3000;
const ON_FAILURE_TREE_HEIGHT = ON_FAILURE_PROCESSOR_COUNT * 57;
const LAST_ON_FAILURE_SELECTOR = `onFailure>${ON_FAILURE_PROCESSOR_COUNT - 1}`;

const processors: Processor[] = Array.from({ length: PROCESSOR_COUNT }, (_, index) => ({
  set: { field: `field_${index}`, value: 'value' },
}));
const onFailureProcessors: Processor[] = Array.from(
  { length: ON_FAILURE_PROCESSOR_COUNT },
  (_, index) => ({ test: { if: `${index} == 5` } })
);

const toRect = (top: number, height: number): DOMRect =>
  ({
    top,
    bottom: top + height,
    left: 0,
    right: 500,
    x: 0,
    y: top,
    width: 500,
    height,
    toJSON: () => ({}),
  }) as DOMRect;

describe('Pipeline Editor in the main app scroll container', () => {
  let scrollContainer: HTMLDivElement;
  let scrollTop: number;

  beforeEach(() => {
    jest.clearAllMocks();
    setupEnvironment();

    scrollTop = 0;
    scrollContainer = document.createElement('div');
    scrollContainer.id = APP_MAIN_SCROLL_CONTAINER_ID;
    Object.defineProperty(scrollContainer, 'scrollTop', { get: () => scrollTop });
    document.body.appendChild(scrollContainer);

    // jsdom has no layout: the container shows VIEWPORT_HEIGHT pixels, each tree sits at its
    // page position, and everything moves up as the container scrolls.
    jest
      .spyOn(Element.prototype, 'getBoundingClientRect')
      .mockImplementation(function (this: Element) {
        if (this === scrollContainer) {
          return toRect(0, VIEWPORT_HEIGHT);
        }
        const pageTop = this.closest('[data-test-subj="onFailure"]') ? ON_FAILURE_TREE_TOP : 0;
        return toRect(pageTop - scrollTop, 0);
      });
  });

  afterEach(() => {
    jest.restoreAllMocks();
    scrollContainer.remove();
  });

  it('moves a processor to the end of a long global on-failure tree after scrolling to it', async () => {
    const onUpdate = jest.fn();
    setup({
      value: { processors, onFailure: onFailureProcessors },
      onFlyoutOpen: jest.fn(),
      onUpdate,
    });

    expect(screen.getByTestId('processors>0')).toBeInTheDocument();
    expect(screen.getByTestId('onFailure>0')).toBeInTheDocument();
    expect(screen.queryByTestId(LAST_ON_FAILURE_SELECTOR)).not.toBeInTheDocument();

    fireEvent.click(within(screen.getByTestId('processors>0')).getByTestId('moveItemButton'));
    // `ProcessorsTree` installs its move-cancel listeners via `setTimeout()`.
    await act(() => new Promise((resolve) => setTimeout(resolve, 0)));

    act(() => {
      scrollTop = ON_FAILURE_TREE_TOP + ON_FAILURE_TREE_HEIGHT - VIEWPORT_HEIGHT;
      fireEvent.scroll(scrollContainer);
    });

    const updateCallsBeforeMove = onUpdate.mock.calls.length;
    fireEvent.click(screen.getByTestId(`dropButtonBelow-${LAST_ON_FAILURE_SELECTOR}`));
    await waitFor(() => expect(onUpdate.mock.calls.length).toBeGreaterThan(updateCallsBeforeMove));

    const [onUpdateResult] = onUpdate.mock.calls[onUpdate.mock.calls.length - 1];
    const data = onUpdateResult.getData();
    expect(data.processors).toEqual(processors.slice(1));
    expect(data.on_failure).toEqual([...onFailureProcessors, processors[0]]);
  });
});

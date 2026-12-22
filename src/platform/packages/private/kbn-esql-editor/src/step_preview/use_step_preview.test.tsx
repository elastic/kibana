/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { act, renderHook } from '@testing-library/react';
import { monaco } from '@kbn/code-editor';
import { getStepColumnChanges, type StepPreviewHost } from '@kbn/esql-browser';
import type { ESQLEditorTelemetryService } from '../telemetry/telemetry_service';
import { buildFakeEditor } from './fake_editor.mock';
import {
  PREVIEW_BUTTON_CLASS,
  PREVIEWED_STEP_CLASS,
  STEP_AFTER_PREVIEW_CLASS,
} from './step_preview_decorations';
import { BUTTON_DELAY_MS, useStepPreview } from './use_step_preview';
import {
  HINT_DELAY_MS,
  MAX_HINT_COUNT,
  PREVIEW_HINT_CLASS,
  PREVIEW_HINT_STORAGE_KEY,
} from './use_step_preview_hint';

jest.mock('@kbn/esql-browser', () => ({
  ...jest.requireActual('@kbn/esql-browser'),
  getStepColumnChanges: jest.fn(),
}));

const query = 'FROM logs\n| WHERE a > 1\n| STATS c = COUNT(*)\n| SORT c';
const { Explicit, NotSet } = monaco.editor.CursorChangeReason;

const setup = ({
  text = query,
  active,
  isEnabled = true,
  hasHost = true,
  hintShownCount = MAX_HINT_COUNT,
}: {
  text?: string;
  active?: StepPreviewHost['active'];
  isEnabled?: boolean;
  hasHost?: boolean;
  hintShownCount?: number;
} = {}) => {
  const fake = buildFakeEditor(text);
  const onPreview = jest.fn();
  const trackStepPreview = jest.fn();
  const isReviewPendingRef = { current: false };
  const store = new Map<string, number>([[PREVIEW_HINT_STORAGE_KEY, hintShownCount]]);
  const storage = {
    get: (key: string) => store.get(key),
    set: (key: string, value: number) => {
      store.set(key, value);
    },
  };
  const telemetryService = { trackStepPreview } as unknown as ESQLEditorTelemetryService;

  const hook = renderHook(
    (props: { active?: StepPreviewHost['active']; isEnabled: boolean }) =>
      useStepPreview({
        host: hasHost ? { onPreview, active: props.active } : undefined,
        isEnabled: props.isEnabled,
        isReviewPendingRef,
        telemetryService,
        storage,
      }),
    { initialProps: { active, isEnabled } }
  );
  act(() => hook.result.current(fake.editor));

  return {
    ...fake,
    ...hook,
    onPreview,
    trackStepPreview,
    isReviewPendingRef,
    getHintShownCount: () => store.get(PREVIEW_HINT_STORAGE_KEY),
    getClassNames: () =>
      fake
        .getDecorations()
        .flatMap(({ options }) => [
          options.glyphMarginClassName,
          options.className,
          options.inlineClassName,
          options.afterContentClassName,
        ])
        .filter(Boolean),
  };
};

const wait = (ms: number) => act(() => jest.advanceTimersByTimeAsync(ms));

describe('useStepPreview', () => {
  beforeEach(() => {
    jest.useFakeTimers();
    jest.mocked(getStepColumnChanges).mockReset().mockResolvedValue(undefined);
  });
  afterEach(() => jest.useRealTimers());

  it('shows the button only on the line of the cursor', async () => {
    const { moveCursorTo, getDecorations } = setup();

    moveCursorTo('| WHERE', NotSet);
    await wait(BUTTON_DELAY_MS);
    expect(getDecorations()).toHaveLength(1);
    expect(getDecorations()[0]).toMatchObject({
      range: { startLineNumber: 2 },
      options: { glyphMarginClassName: PREVIEW_BUTTON_CLASS },
    });

    moveCursorTo('| STATS', NotSet);
    await wait(BUTTON_DELAY_MS);
    expect(getDecorations()).toHaveLength(1);
    expect(getDecorations()[0].range.startLineNumber).toBe(3);
  });

  it('shows the button on the last step too', async () => {
    const { moveCursorTo, getDecorations } = setup();

    moveCursorTo('| SORT', NotSet);
    await wait(BUTTON_DELAY_MS);

    expect(getDecorations()).toHaveLength(1);
    expect(getDecorations()[0].range.startLineNumber).toBe(4);
  });

  it('adds what the step does to the columns to the tooltip', async () => {
    jest.mocked(getStepColumnChanges).mockResolvedValue({ added: ['c'], removed: ['a', 'b'] });
    const { moveCursorTo, getDecorations } = setup();

    moveCursorTo('| STATS', NotSet);
    await wait(BUTTON_DELAY_MS);

    expect(getDecorations()[0].options.glyphMarginHoverMessage).toEqual([
      { value: expect.stringContaining('Preview the rows after this step') },
      { value: 'Adds 1 column: `c`' },
      { value: 'Removes 2 columns: `a`, `b`' },
    ]);
  });

  it('never previews without the user asking for it', async () => {
    const { moveCursorTo, edit, onPreview } = setup();

    moveCursorTo('| WHERE', Explicit);
    await wait(HINT_DELAY_MS);
    edit(`${query} DESC`);
    await wait(HINT_DELAY_MS);

    expect(onPreview).not.toHaveBeenCalled();
  });

  it.each([
    ['gutter_button', 'clickOn', PREVIEW_BUTTON_CLASS],
    ['shortcut', 'runAction', 'esql.previewStep'],
  ] as const)('previews the step of the cursor with the %s', (trigger, act_, target) => {
    const { moveCursorTo, onPreview, trackStepPreview, ...fake } = setup();
    moveCursorTo('| STATS', NotSet);

    fake[act_](target);

    expect(onPreview).toHaveBeenCalledTimes(1);
    expect(onPreview.mock.calls[0][0]).toMatchObject({ query, activeIndex: 2 });
    expect(onPreview.mock.calls[0][0].steps).toHaveLength(4);
    expect(trackStepPreview).toHaveBeenCalledWith({
      action: 'opened',
      trigger,
      stepIndex: 2,
      stepCount: 4,
    });
  });

  it('ignores clicks next to the button', () => {
    const { clickOn, onPreview } = setup();

    clickOn('somethingElse');

    expect(onPreview).not.toHaveBeenCalled();
  });

  it('does nothing while an AI change waits for a review', () => {
    const { moveCursorTo, runAction, isReviewPendingRef, onPreview } = setup();

    isReviewPendingRef.current = true;
    moveCursorTo('| WHERE', NotSet);
    runAction('esql.previewStep');

    expect(onPreview).not.toHaveBeenCalled();
  });

  it('highlights the previewed step and dims the ones after it, until the query changes', () => {
    const { getDecorations, getClassNames, edit, rerender } = setup({
      active: { query, index: 1 },
    });

    expect(getClassNames()).toEqual([PREVIEWED_STEP_CLASS, STEP_AFTER_PREVIEW_CLASS]);
    expect(getDecorations()[0].range).toMatchObject({ startLineNumber: 2, endLineNumber: 2 });
    expect(getDecorations()[1].range).toMatchObject({ startLineNumber: 2, endLineNumber: 4 });

    act(() => edit(`${query} DESC`));
    expect(getClassNames()).toEqual([]);

    act(() => edit(query));
    expect(getClassNames()).toHaveLength(2);

    rerender({ active: undefined, isEnabled: true });
    expect(getClassNames()).toEqual([]);
  });

  it.each([
    ['in a disabled editor', { isEnabled: false }],
    ['when the application does not show previews', { hasHost: false }],
  ])('has no button, hint or shortcut %s', async (_, params) => {
    const { moveCursorTo, runAction, getDecorations, onPreview } = setup({
      ...params,
      hintShownCount: 0,
    });

    moveCursorTo('| WHERE', Explicit);
    await wait(HINT_DELAY_MS);
    runAction('esql.previewStep');

    expect(getDecorations()).toEqual([]);
    expect(onPreview).not.toHaveBeenCalled();
  });

  it('removes its decorations, listeners and action on unmount', async () => {
    const { moveCursorTo, unmount, getDecorations, getListenerCount } = setup({
      active: { query, index: 1 },
      hintShownCount: 0,
    });
    moveCursorTo('| WHERE', Explicit);
    await wait(HINT_DELAY_MS);
    expect(getListenerCount()).toBeGreaterThan(0);

    unmount();

    expect(getDecorations()).toEqual([]);
    expect(getListenerCount()).toBe(0);
  });

  describe('first-time hint', () => {
    it('shows after the user moves the cursor, and counts how often', async () => {
      const { moveCursorTo, getClassNames, getHintShownCount } = setup({ hintShownCount: 0 });

      moveCursorTo('| WHERE', Explicit);
      await wait(HINT_DELAY_MS);
      expect(getClassNames()).toContain(PREVIEW_HINT_CLASS);
      expect(getHintShownCount()).toBe(1);
    });

    it('does not show when something else moved the cursor', async () => {
      const { moveCursorTo, getClassNames } = setup({ hintShownCount: 0 });

      moveCursorTo('| WHERE', NotSet);
      await wait(HINT_DELAY_MS);

      expect(getClassNames()).not.toContain(PREVIEW_HINT_CLASS);
    });

    it('does not show for a short query, or once it was shown often enough', async () => {
      const short = setup({ text: 'FROM logs\n| LIMIT 5', hintShownCount: 0 });
      short.moveCursorTo('FROM', Explicit);
      const shownEnough = setup({ hintShownCount: MAX_HINT_COUNT });
      shownEnough.moveCursorTo('| WHERE', Explicit);
      await wait(HINT_DELAY_MS);

      expect(short.getClassNames()).not.toContain(PREVIEW_HINT_CLASS);
      expect(shownEnough.getClassNames()).not.toContain(PREVIEW_HINT_CLASS);
    });

    it('does not come back once the user previewed a step', async () => {
      const { moveCursorTo, runAction, getClassNames } = setup({ hintShownCount: 0 });
      moveCursorTo('| WHERE', NotSet);
      runAction('esql.previewStep');

      moveCursorTo('| STATS', Explicit);
      await wait(HINT_DELAY_MS);

      expect(getClassNames()).not.toContain(PREVIEW_HINT_CLASS);
    });
  });
});

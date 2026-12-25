/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { STATS_BATCH_DEBOUNCE_MS } from '../../../../unit_stats/state_management/constants';
import { ACTIVITY_STATUS, type ActivityStatus } from './activity_status';
import {
  ACTIVITY_LINE_VARIANT,
  ActivityStatusLine,
  UNIT_NOT_DETECTED_ERROR,
  type ActivityError,
  type ActivityLineVariant,
} from './activity_status_line';

const TEST_ID = 'line';
const ERROR: ActivityError = { code: 'unavailable', reason: 'Elasticsearch is unavailable' };

const renderLine = (status: ActivityStatus, variant: ActivityLineVariant, error?: ActivityError) =>
  render(
    <ActivityStatusLine status={status} variant={variant} error={error} dataTestSubj={TEST_ID} />
  );

const lineText = () => screen.queryByTestId(TEST_ID)?.textContent ?? null;

describe('ActivityStatusLine', () => {
  beforeEach(() => {
    jest.useFakeTimers();
  });

  afterEach(() => {
    jest.useRealTimers();
  });

  describe('statuses the node shows as its own numbers', () => {
    it.each([ACTIVITY_STATUS.running, ACTIVITY_STATUS.noData])(
      'renders nothing for %s',
      (status) => {
        renderLine(status, ACTIVITY_LINE_VARIANT.dot);

        expect(lineText()).toBeNull();
      }
    );
  });

  describe('waiting', () => {
    it.each([
      { variant: ACTIVITY_LINE_VARIANT.dot, expected: 'Waiting for data' },
      { variant: ACTIVITY_LINE_VARIANT.compact, expected: 'Waiting' },
    ])('shows "$expected" at once for the $variant variant', ({ variant, expected }) => {
      renderLine(ACTIVITY_STATUS.waiting, variant);

      expect(lineText()).toBe(expected);
    });
  });

  describe('loading', () => {
    it.each([
      { variant: ACTIVITY_LINE_VARIANT.dot, expected: 'Waiting for data' },
      { variant: ACTIVITY_LINE_VARIANT.compact, expected: 'Waiting' },
    ])(
      'shows nothing until the batching delay has passed, then the Waiting text, for the $variant variant',
      ({ variant, expected }) => {
        renderLine(ACTIVITY_STATUS.loading, variant);

        expect(lineText()).toBeNull();

        act(() => {
          jest.advanceTimersByTime(STATS_BATCH_DEBOUNCE_MS - 1);
        });
        expect(lineText()).toBeNull();

        act(() => {
          jest.advanceTimersByTime(1);
        });
        expect(lineText()).toBe(expected);
      }
    );

    it('never shows when the stats arrive before the delay', () => {
      const { rerender } = renderLine(ACTIVITY_STATUS.loading, ACTIVITY_LINE_VARIANT.dot);

      act(() => {
        jest.advanceTimersByTime(STATS_BATCH_DEBOUNCE_MS - 1);
      });
      rerender(
        <ActivityStatusLine
          status={ACTIVITY_STATUS.running}
          variant={ACTIVITY_LINE_VARIANT.dot}
          dataTestSubj={TEST_ID}
        />
      );
      act(() => {
        jest.advanceTimersByTime(STATS_BATCH_DEBOUNCE_MS);
      });

      expect(lineText()).toBeNull();
    });

    it('goes away when the stats arrive after it showed', () => {
      const { rerender } = renderLine(ACTIVITY_STATUS.loading, ACTIVITY_LINE_VARIANT.dot);

      act(() => {
        jest.advanceTimersByTime(STATS_BATCH_DEBOUNCE_MS);
      });
      expect(lineText()).toBe('Waiting for data');

      rerender(
        <ActivityStatusLine
          status={ACTIVITY_STATUS.running}
          variant={ACTIVITY_LINE_VARIANT.dot}
          dataTestSubj={TEST_ID}
        />
      );

      expect(lineText()).toBeNull();
    });
  });

  describe('something went wrong', () => {
    it.each([
      { variant: ACTIVITY_LINE_VARIANT.dot, expected: 'Something went wrong.' },
      { variant: ACTIVITY_LINE_VARIANT.compact, expected: 'Failed' },
    ])('shows "$expected" at once for the $variant variant', ({ variant, expected }) => {
      renderLine(ACTIVITY_STATUS.somethingWentWrong, variant, ERROR);

      expect(lineText()).toBe(expected);
    });

    it('opens the tooltip by keyboard focus, and is only focusable with a reason', async () => {
      const { unmount } = renderLine(
        ACTIVITY_STATUS.somethingWentWrong,
        ACTIVITY_LINE_VARIANT.dot,
        ERROR
      );

      act(() => {
        screen.getByTestId(TEST_ID).focus();
      });

      expect(await screen.findByText('Elasticsearch is unavailable (unavailable)')).toBeTruthy();

      unmount();
      renderLine(ACTIVITY_STATUS.somethingWentWrong, ACTIVITY_LINE_VARIANT.dot);

      expect(screen.getByTestId(TEST_ID).hasAttribute('tabindex')).toBe(false);
    });

    it('shows the reason and the code in a tooltip', async () => {
      renderLine(ACTIVITY_STATUS.somethingWentWrong, ACTIVITY_LINE_VARIANT.dot, ERROR);

      fireEvent.mouseOver(screen.getByTestId(TEST_ID));

      expect(await screen.findByText('Elasticsearch is unavailable (unavailable)')).toBeTruthy();
    });

    it('shows only the code in the tooltip when there is no reason', async () => {
      renderLine(ACTIVITY_STATUS.somethingWentWrong, ACTIVITY_LINE_VARIANT.dot, {
        code: 'down',
        reason: '',
      });

      fireEvent.mouseOver(screen.getByTestId(TEST_ID));

      expect(await screen.findByText('down')).toBeTruthy();
    });

    it('shows only the reason in the tooltip when there is no code', async () => {
      renderLine(
        ACTIVITY_STATUS.somethingWentWrong,
        ACTIVITY_LINE_VARIANT.dot,
        UNIT_NOT_DETECTED_ERROR
      );

      fireEvent.mouseOver(screen.getByTestId(TEST_ID));

      expect(
        await screen.findByText(
          "The unit's deployment was not detected. If this continues, contact support."
        )
      ).toBeTruthy();
    });

    it('shows the line with no tooltip when there is no error', () => {
      renderLine(ACTIVITY_STATUS.somethingWentWrong, ACTIVITY_LINE_VARIANT.dot);

      fireEvent.mouseOver(screen.getByTestId(TEST_ID));

      expect(lineText()).toBe('Something went wrong.');
      expect(screen.queryByRole('tooltip')).toBeNull();
    });
  });
});

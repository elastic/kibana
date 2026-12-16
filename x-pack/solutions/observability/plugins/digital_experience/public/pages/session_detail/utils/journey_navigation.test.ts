/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { emptyWebVitals, type SessionPageVisit } from '../../../../common/sessions';
import {
  AUTO_COLLAPSE_ABOVE_VISITS,
  AUTO_OPEN_ISSUE_VISITS,
  AUTO_OPEN_ISSUES_UP_TO_VISITS,
  hasIssue,
  initialOpenVisits,
  issueVisitIndexes,
  nearestVisibleVisit,
  scrollContainerOf,
  scrollParentOf,
  scrollToEdge,
  stepIssue,
  steppedVisibleVisit,
} from './journey_navigation';

const visit = (overrides: Partial<SessionPageVisit> = {}): SessionPageVisit => ({
  page: '/',
  url: 'https://shop.example.com/',
  startTime: '2026-10-20T10:00:00.000Z',
  endTime: '2026-10-20T10:00:10.000Z',
  durationMs: 10_000,
  clickCount: 0,
  errorCount: 0,
  frustrationCount: 0,
  webVitals: emptyWebVitals(),
  experience: 'good',
  load: null,
  requestCount: 0,
  failedRequestCount: 0,
  transferSize: 0,
  ...overrides,
});

describe('hasIssue and issueVisitIndexes', () => {
  it('counts an error, a frustration signal and a failed request as an issue, and clicks as none', () => {
    expect(hasIssue(visit({ clickCount: 9, requestCount: 9 }))).toBe(false);
    expect(hasIssue(visit({ errorCount: 1 }))).toBe(true);
    expect(hasIssue(visit({ frustrationCount: 1 }))).toBe(true);
    expect(hasIssue(visit({ failedRequestCount: 1 }))).toBe(true);
  });

  it('lists the visits with an issue, in order', () => {
    expect(
      issueVisitIndexes([
        visit(),
        visit({ errorCount: 2 }),
        visit(),
        visit({ failedRequestCount: 1 }),
      ])
    ).toEqual([1, 3]);
    expect(issueVisitIndexes([])).toEqual([]);
  });
});

describe('initialOpenVisits', () => {
  /** Visits of which those at `withIssues` had an error. */
  const visitsWith = (count: number, withIssues: number[] = []) =>
    Array.from({ length: count }, (_, index) =>
      visit({ errorCount: withIssues.includes(index) ? 1 : 0 })
    );

  it('opens every visit of a short session, issues or not', () => {
    expect([...initialOpenVisits(visitsWith(3))]).toEqual([0, 1, 2]);
    expect(initialOpenVisits(visitsWith(AUTO_COLLAPSE_ABOVE_VISITS)).size).toBe(
      AUTO_COLLAPSE_ABOVE_VISITS
    );
    expect(initialOpenVisits([]).size).toBe(0);
  });

  it('opens only the visits with issues of a medium session', () => {
    const visits = visitsWith(AUTO_COLLAPSE_ABOVE_VISITS + 5, [2, 9, 21]);

    expect([...initialOpenVisits(visits)]).toEqual([2, 9, 21]);
  });

  it('opens no more than the first few visits with issues of a medium session', () => {
    const all = Array.from({ length: AUTO_OPEN_ISSUES_UP_TO_VISITS }, (_, index) => index);
    const open = initialOpenVisits(visitsWith(AUTO_OPEN_ISSUES_UP_TO_VISITS, all));

    expect([...open]).toEqual(all.slice(0, AUTO_OPEN_ISSUE_VISITS));
  });

  it('opens nothing of a medium session without issues, nor of a long one', () => {
    expect(initialOpenVisits(visitsWith(AUTO_COLLAPSE_ABOVE_VISITS + 1)).size).toBe(0);
    const longWithIssues = visitsWith(AUTO_OPEN_ISSUES_UP_TO_VISITS + 1, [1, 2, 3]);
    expect(initialOpenVisits(longWithIssues).size).toBe(0);
  });
});

describe('stepIssue', () => {
  it('goes to the first issue forward and the last backward, before the first step', () => {
    expect(stepIssue(5, null, 1)).toBe(0);
    expect(stepIssue(5, null, -1)).toBe(4);
  });

  it('moves one issue at a time, and wraps around at both ends', () => {
    expect(stepIssue(5, 1, 1)).toBe(2);
    expect(stepIssue(5, 1, -1)).toBe(0);
    expect(stepIssue(5, 4, 1)).toBe(0);
    expect(stepIssue(5, 0, -1)).toBe(4);
    expect(stepIssue(1, 0, 1)).toBe(0);
  });
});

describe('scrolling to the ends of the page', () => {
  afterEach(() => {
    document.body.innerHTML = '';
  });

  /** A scrolling container around an element, as the page's content is. */
  const inScroller = () => {
    const container = document.createElement('div');
    container.style.overflowY = 'auto';
    Object.defineProperty(container, 'scrollHeight', { value: 5_000, configurable: true });
    Object.defineProperty(container, 'clientHeight', { value: 500, configurable: true });
    container.scrollTo = jest.fn();
    const element = document.createElement('div');
    container.appendChild(element);
    document.body.appendChild(container);
    return { container, element };
  };

  it('finds the nearest ancestor that scrolls, and none when nothing does', () => {
    const { container, element } = inScroller();

    expect(scrollParentOf(element)).toBe(container);
    expect(scrollParentOf(document.createElement('div'))).toBeNull();
    expect(scrollParentOf(null)).toBeNull();
  });

  it('finds a container set to scroll before it has overflowed, as a list being drawn is in', () => {
    const container = document.createElement('div');
    container.style.overflowY = 'auto';
    const element = document.createElement('div');
    container.appendChild(element);
    document.body.appendChild(container);

    // Nothing has overflowed yet, so it is not yet "the one that scrolls", but it is the one set to.
    expect(scrollParentOf(element)).toBeNull();
    expect(scrollContainerOf(element)).toBe(container);
    expect(scrollContainerOf(document.createElement('div'))).toBeNull();
    expect(scrollContainerOf(null)).toBeNull();
  });

  it('scrolls that container to its top or its end', () => {
    const { container, element } = inScroller();

    scrollToEdge(element, 'top');
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'smooth' });
    scrollToEdge(element, 'end');
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 5_000, behavior: 'smooth' });
    // At once, where smooth would be cut short by a list that measures as it scrolls.
    scrollToEdge(element, 'top', 'auto');
    expect(container.scrollTo).toHaveBeenLastCalledWith({ top: 0, behavior: 'auto' });
  });

  it('scrolls the window when nothing around the element scrolls', () => {
    window.scrollTo = jest.fn();
    const element = document.createElement('div');
    document.body.appendChild(element);

    scrollToEdge(element, 'top');

    expect(window.scrollTo).toHaveBeenCalledWith({ top: 0, behavior: 'smooth' });
  });
});

describe('nearestVisibleVisit', () => {
  it('keeps a visit that shows, and every visit when none is left out', () => {
    expect(nearestVisibleVisit(4, new Set([1, 4, 9]))).toBe(4);
    expect(nearestVisibleVisit(4, null)).toBe(4);
  });

  it('goes to the nearest visit that shows, the earlier one on a tie', () => {
    expect(nearestVisibleVisit(7, new Set([6, 9]))).toBe(6);
    expect(nearestVisibleVisit(8, new Set([6, 9]))).toBe(9);
    expect(nearestVisibleVisit(5, new Set([4, 6]))).toBe(4);
    expect(nearestVisibleVisit(0, new Set([3, 8]))).toBe(3);
    expect(nearestVisibleVisit(20, new Set([3, 8]))).toBe(8);
  });

  it('finds none when no visit shows', () => {
    expect(nearestVisibleVisit(2, new Set())).toBeNull();
  });
});

describe('steppedVisibleVisit', () => {
  it('steps through every visit when none is left out, and stays at either end', () => {
    expect(steppedVisibleVisit(2, 'next', null, 5)).toBe(3);
    expect(steppedVisibleVisit(2, 'previous', null, 5)).toBe(1);
    expect(steppedVisibleVisit(4, 'next', null, 5)).toBe(4);
    expect(steppedVisibleVisit(0, 'previous', null, 5)).toBe(0);
    expect(steppedVisibleVisit(2, 'first', null, 5)).toBe(0);
    expect(steppedVisibleVisit(2, 'last', null, 5)).toBe(4);
  });

  it('steps over the visits a search leaves out', () => {
    const visible = new Set([1, 4, 7]);

    expect(steppedVisibleVisit(1, 'next', visible, 10)).toBe(4);
    expect(steppedVisibleVisit(5, 'next', visible, 10)).toBe(7);
    expect(steppedVisibleVisit(5, 'previous', visible, 10)).toBe(4);
    expect(steppedVisibleVisit(7, 'next', visible, 10)).toBe(7);
    expect(steppedVisibleVisit(4, 'first', visible, 10)).toBe(1);
    expect(steppedVisibleVisit(4, 'last', visible, 10)).toBe(7);
  });

  it('stays where it is when no visit shows', () => {
    expect(steppedVisibleVisit(3, 'next', new Set(), 10)).toBe(3);
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { SessionPageVisit } from '../../../../common/sessions';

/** A session with more page visits than this starts with most of them closed, as there is too much to read. */
export const AUTO_COLLAPSE_ABOVE_VISITS = 20;

/**
 * A session with more page visits than `AUTO_COLLAPSE_ABOVE_VISITS` and no more than this starts
 * with only its first visits with issues open; a longer one starts with all closed, and its
 * toolbar finds the issues.
 */
export const AUTO_OPEN_ISSUES_UP_TO_VISITS = 50;

/** The most visits with issues a medium session starts with open, so that its page still scans. */
export const AUTO_OPEN_ISSUE_VISITS = 10;

/**
 * A journey of more visits than this draws only the ones near the screen. A shorter one draws them
 * all, which costs little and keeps every card in the page for the browser's own find.
 */
export const VIRTUALIZE_ABOVE_VISITS = 50;

/** Whether the visit had an error, a frustration signal or a failed request. */
export const hasIssue = ({
  errorCount,
  frustrationCount,
  failedRequestCount,
}: Pick<SessionPageVisit, 'errorCount' | 'frustrationCount' | 'failedRequestCount'>): boolean =>
  errorCount > 0 || frustrationCount > 0 || failedRequestCount > 0;

/** The indices of the visits that had an issue, in order. */
export const issueVisitIndexes = (visits: SessionPageVisit[]): number[] =>
  visits.flatMap((visit, index) => (hasIssue(visit) ? [index] : []));

/**
 * The visits open when a session is shown: all of a short one, the first few with issues of a
 * medium one, which is what is looked for in it, and none of a long one.
 */
export const initialOpenVisits = (visits: SessionPageVisit[]): ReadonlySet<number> => {
  if (visits.length <= AUTO_COLLAPSE_ABOVE_VISITS) {
    return new Set(visits.map((_, index) => index));
  }
  if (visits.length <= AUTO_OPEN_ISSUES_UP_TO_VISITS) {
    return new Set(issueVisitIndexes(visits).slice(0, AUTO_OPEN_ISSUE_VISITS));
  }
  return new Set();
};

/**
 * The visit to go to for `index` when only some visits show: itself when it shows, else the nearest
 * one that does, the earlier one on a tie. Null when none show. With no narrowing, every visit shows.
 */
export const nearestVisibleVisit = (
  index: number,
  visible: ReadonlySet<number> | null
): number | null => {
  if (visible === null || visible.has(index)) {
    return index;
  }
  let nearest: number | null = null;
  for (const candidate of visible) {
    const distance = Math.abs(candidate - index);
    const best = nearest === null ? Infinity : Math.abs(nearest - index);
    if (distance < best || (distance === best && candidate < (nearest ?? Infinity))) {
      nearest = candidate;
    }
  }
  return nearest;
};

export type VisitStep = 'previous' | 'next' | 'first' | 'last';

/**
 * The visit a step from `index` lands on among the visits that show, for the arrow keys on the
 * timeline: it does not wrap, and stays where it is at either end. With no narrowing, every visit shows.
 */
export const steppedVisibleVisit = (
  index: number,
  step: VisitStep,
  visible: ReadonlySet<number> | null,
  count: number
): number => {
  const shown =
    visible === null
      ? Array.from({ length: count }, (_, i) => i)
      : [...visible].sort((a, b) => a - b);
  if (shown.length === 0) {
    return index;
  }
  switch (step) {
    case 'first':
      return shown[0];
    case 'last':
      return shown[shown.length - 1];
    case 'next':
      return shown.find((candidate) => candidate > index) ?? index;
    default:
      return shown.findLast((candidate) => candidate < index) ?? index;
  }
};

/**
 * The issue a step from `current` lands on, as its position among the `issueCount` issues, wrapping
 * around at both ends. With no current issue, forward goes to the first and back to the last.
 */
export const stepIssue = (
  issueCount: number,
  current: number | null,
  direction: 1 | -1
): number => {
  if (current === null) {
    return direction === 1 ? 0 : issueCount - 1;
  }
  return (current + direction + issueCount) % issueCount;
};

/** The nearest ancestor that scrolls: Kibana's app content scrolls inside the page, not the window. */
export const scrollParentOf = (element: HTMLElement | null): HTMLElement | null => {
  let parent = element?.parentElement ?? null;
  while (parent) {
    const { overflowY } = window.getComputedStyle(parent);
    if (
      (overflowY === 'auto' || overflowY === 'scroll') &&
      parent.scrollHeight > parent.clientHeight
    ) {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
};

/**
 * The nearest ancestor that is set to scroll, whether or not it has overflowed yet: what a list
 * that is still being drawn scrolls in. Null when the window scrolls.
 */
export const scrollContainerOf = (element: HTMLElement | null): HTMLElement | null => {
  let parent = element?.parentElement ?? null;
  while (parent) {
    const { overflowY } = window.getComputedStyle(parent);
    if (overflowY === 'auto' || overflowY === 'scroll') {
      return parent;
    }
    parent = parent.parentElement;
  }
  return null;
};

/** Scrolls what the element is in to the top or the bottom of the page. */
export const scrollToEdge = (
  element: HTMLElement | null,
  edge: 'top' | 'end',
  behavior: ScrollBehavior = 'smooth'
): void => {
  const container = scrollParentOf(element);
  if (container) {
    container.scrollTo({ top: edge === 'top' ? 0 : container.scrollHeight, behavior });
    return;
  }
  window.scrollTo({
    top: edge === 'top' ? 0 : document.documentElement.scrollHeight,
    behavior,
  });
};

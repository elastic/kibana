/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  computeJourney,
  entryPages,
  withoutRepeats,
  type JourneyResult,
  type JourneySession,
} from './journey';

const session = (sessionId: string, ...pages: string[]): JourneySession => ({ sessionId, pages });
const options = { startPage: '/', depth: 3, pagesPerStep: 2 };

const sessionsOf = (result: JourneyResult, id: string): number =>
  result.nodes.find((node) => node.id === id)?.sessions ?? 0;
const linkOf = (result: JourneyResult, source: string, target: string): number =>
  result.links.find((link) => link.source === source && link.target === target)?.sessions ?? 0;

describe('computeJourney', () => {
  const sessions = [
    session('a', '/', '/product', '/cart', '/pay'),
    session('b', '/', '/product', '/cart'),
    session('c', '/', '/product'),
    session('d', '/'),
    session('e', '/', '/search', '/product'),
    session('f', '/product', '/'),
    session('g', '/cart'),
  ];
  const result = computeJourney(sessions, options);

  it('follows the sessions that viewed the start page, from it', () => {
    expect(result.sessions).toBe(6);
    expect(sessionsOf(result, '0:/')).toBe(6);
  });

  it('starts a session that viewed the start page late at that view', () => {
    expect(linkOf(result, '0:/', '1:exit')).toBe(1 + 1);
  });

  it('counts the sessions that make each move between pages', () => {
    expect(linkOf(result, '0:/', '1:/product')).toBe(3);
    expect(linkOf(result, '1:/product', '2:/cart')).toBe(2);
    expect(linkOf(result, '2:/cart', '3:/pay')).toBe(1);
    expect(linkOf(result, '2:/cart', '3:exit')).toBe(1);
  });

  it('adds the exit of the sessions that leave on a page, at the step after it', () => {
    expect(sessionsOf(result, '2:exit')).toBe(1);
    expect(sessionsOf(result, '1:exit')).toBe(2);
  });

  it('keeps every session in each column: the nodes of a step add up to the sessions that reach it', () => {
    const total = (step: number) =>
      result.nodes.filter((node) => node.step === step).reduce((sum, node) => sum + node.sessions, 0);
    expect(total(0)).toBe(6);
    expect(total(1)).toBe(6);
  });

  it('groups the pages beyond the busiest of a step', () => {
    const grouped = computeJourney(sessions, { ...options, pagesPerStep: 1 });
    expect(sessionsOf(grouped, '1:other')).toBe(1);
    expect(sessionsOf(grouped, '1:/product')).toBe(3);
    expect(linkOf(grouped, '1:other', '2:other')).toBe(1);
  });

  it('stops at the depth without an exit for the sessions that go on', () => {
    const shallow = computeJourney(sessions, { ...options, depth: 1 });
    expect(shallow.nodes.every((node) => node.step <= 1)).toBe(true);
    expect(sessionsOf(shallow, '1:/product')).toBe(3);
  });

  it('ignores reloads and repeated views of a page', () => {
    const reloaded = computeJourney([session('r', '/', '/', '/product', '/product')], options);
    expect(linkOf(reloaded, '0:/', '1:/product')).toBe(1);
    expect(withoutRepeats(['/', '/', '/a', '/'])).toEqual(['/', '/a', '/']);
  });

  it('is empty when no session viewed the start page', () => {
    const empty = computeJourney([session('z', '/cart')], options);
    expect(empty.sessions).toBe(0);
    expect(empty.nodes).toEqual([]);
    expect(empty.links).toEqual([]);
  });
});

describe('entryPages', () => {
  it('lists the first pages of the sessions, most common first', () => {
    expect(entryPages([session('a', '/', '/x'), session('b', '/'), session('c', '/p'), session('d')])).toEqual([
      { page: '/', sessions: 2 },
      { page: '/p', sessions: 1 },
    ]);
  });
});

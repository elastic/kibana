/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  isOutstandingShare,
  outstandingJourneySignals,
  decodeJourneyPath,
  decodeJourneyStep,
  encodeJourneyPath,
  encodeJourneyStep,
  type JourneyStep,
} from './journeys';

describe('journey steps', () => {
  it.each<JourneyStep>([
    { type: 'page', key: '/checkout' },
    { type: 'page', key: 'https://shop.test:8080/a' },
    { type: 'click', key: 'button#buy:not(.disabled)' },
    { type: 'action', key: 'add_to_cart' },
  ])('reads back %p, colons in its key included', (step) => {
    expect(decodeJourneyStep(encodeJourneyStep(step))).toEqual(step);
  });

  it.each(['/checkout', 'screen:/home', 'page:', 'page:   ', ':/home'])(
    'reads %p as no step',
    (value) => {
      expect(decodeJourneyStep(value)).toBeUndefined();
    }
  );
});

describe('journey paths', () => {
  it('reads back the nodes it encodes', () => {
    const path = [
      { offset: 1, id: 'page:/checkout' },
      { offset: 3, id: 'exit' },
      { offset: -2, id: 'page:/a,b' },
    ];
    expect(decodeJourneyPath(encodeJourneyPath(path))).toEqual(path);
  });

  it.each([
    ['not JSON', 'page:/x'],
    ['not a list', '{"offset":1}'],
    ['a node without an id', '[[1]]'],
    ['an offset that is not a whole number', '[[1.5,"page:/x"]]'],
    ['an offset past the longest journey', '[[10,"page:/x"]]'],
    ['two nodes of one column', '[[1,"page:/x"],[1,"page:/y"]]'],
    ['an empty id', '[[1,""]]'],
  ])('reads %s as no path', (_, value) => {
    expect(decodeJourneyPath(value)).toBeUndefined();
  });
});

describe('isOutstandingShare', () => {
  it('calls out a share of at least 5% and 1.5 times the journey’s', () => {
    expect(isOutstandingShare(0.2, 0.1)).toBe(true);
    expect(isOutstandingShare(0.14, 0.1)).toBe(false);
    expect(isOutstandingShare(0.04, 0.01)).toBe(false);
    expect(isOutstandingShare(0.05, 0)).toBe(true);
  });
});

describe('outstandingJourneySignals', () => {
  const baseline = { jsErrors: 0.02, failedRequests: 0.01, frustration: 0.05, poorLcp: 0.1 };
  const node = {
    offset: 1,
    id: 'page:/cart',
    sessions: 40,
    lcpSessions: 20,
    jsErrors: 0.02,
    failedRequests: 0.01,
    frustration: 0.05,
    poorLcp: 0.1,
  };

  it('calls out what the sessions hit far more than the journey, the most above it first', () => {
    expect(
      outstandingJourneySignals(
        { ...node, jsErrors: 0.2, failedRequests: 0.06, frustration: 0.1, poorLcp: 0.2 },
        baseline
      )
    ).toEqual(['jsErrors', 'failedRequests', 'frustration', 'poorLcp']);
  });

  it('leaves out a small share, one close to the journey, and one of too few sessions', () => {
    expect(outstandingJourneySignals({ ...node, jsErrors: 0.04 }, baseline)).toEqual([]);
    expect(outstandingJourneySignals({ ...node, frustration: 0.07 }, baseline)).toEqual([]);
    expect(outstandingJourneySignals({ ...node, sessions: 9, jsErrors: 0.5 }, baseline)).toEqual(
      []
    );
    expect(outstandingJourneySignals({ ...node, lcpSessions: 9, poorLcp: 0.5 }, baseline)).toEqual(
      []
    );
  });
});

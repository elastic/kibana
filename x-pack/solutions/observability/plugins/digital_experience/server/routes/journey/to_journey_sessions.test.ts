/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { toJourneyPages, toJourneySessions } from './to_journey_sessions';

const FIELD = 'attributes.url.template';

describe('toJourneySessions', () => {
  it('reads the pages of each session in the order of its views', () => {
    expect(
      toJourneySessions(
        [
          {
            key: 'a',
            path: { top: [{ metrics: { [FIELD]: '/' } }, { metrics: { [FIELD]: '/cart' } }] },
          },
        ],
        FIELD
      )
    ).toEqual([{ sessionId: 'a', pages: ['/', '/cart'] }]);
  });

  it('skips a view without a page', () => {
    expect(
      toJourneySessions(
        [{ key: 'a', path: { top: [{ metrics: { [FIELD]: null } }, { metrics: { [FIELD]: '/x' } }] } }],
        FIELD
      )
    ).toEqual([{ sessionId: 'a', pages: ['/x'] }]);
  });
});

describe('toJourneyPages', () => {
  it('lists the pages with their views, keeping the order', () => {
    expect(toJourneyPages([{ key: '/', doc_count: 4 }])).toEqual([{ path: '/', views: 4 }]);
  });
});

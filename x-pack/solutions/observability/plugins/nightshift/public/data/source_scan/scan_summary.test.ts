/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { foundPath, learnedInPath, reviewPath, wikiPath } from './scan_summary';
import { makeScan } from './test_utils';

describe('foundPath', () => {
  it('always opens the wiki narrowed to that scan run', () => {
    expect(
      foundPath(
        makeScan({
          scan_id: 'es-1',
          source: 'elasticsearch',
          counts: { teams: 0, services: 44 },
        })
      )
    ).toBe('/knowledge/wiki?learned_in=es-1');
    expect(foundPath(makeScan({ scan_id: 'scan-1', source: 'github' }))).toBe(
      '/knowledge/wiki?learned_in=scan-1'
    );
    expect(
      foundPath(
        makeScan({
          scan_id: 'r-1',
          source: 'rootly',
          counts: { teams: 12, services: 0 },
        })
      )
    ).toBe('/knowledge/wiki?learned_in=r-1');
    expect(
      foundPath(
        makeScan({
          scan_id: 'w-1',
          source: 'github',
          counts: { teams: 0, services: 0, wiki_pages: 3 },
        })
      )
    ).toBe('/knowledge/wiki?learned_in=w-1');
  });
});

describe('learnedInPath / wikiPath / reviewPath', () => {
  it('learnedInPath stays the wiki Learned in URL', () => {
    expect(learnedInPath('scan-9')).toBe('/knowledge/wiki?learned_in=scan-9');
  });

  it('wikiPath is only set when the scan wrote wiki pages', () => {
    expect(wikiPath(makeScan({ counts: { wiki_pages: 0 } }))).toBeUndefined();
    expect(wikiPath(makeScan({ connector_id: 'c-1', counts: { wiki_pages: 2 } }))).toBe(
      '/knowledge/wiki?source=c-1'
    );
  });

  it('reviewPath prefers Services for GitHub and elasticsearch', () => {
    expect(reviewPath(makeScan({ source: 'github', connector_id: 'c' }))).toContain('/services?');
    expect(
      reviewPath(
        makeScan({
          source: 'elasticsearch',
          connector_id: 'c',
          counts: { teams: 0, services: 10 },
        })
      )
    ).toContain('/services?');
  });
});

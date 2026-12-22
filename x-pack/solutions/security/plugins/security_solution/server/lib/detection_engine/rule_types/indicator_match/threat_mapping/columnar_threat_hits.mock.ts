/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ThreatListItem } from './types';

/**
 * Threat hits captured verbatim from Elasticsearch 9.7.0-SNAPSHOT (build 4631b5b8) on 2026-12-01,
 * searching an index created with `index.mode: logsdb_columnar` and the same `_source` filter the
 * indicator match rule sends (`['threat.indicator.domain', 'threat.indicator.*', 'threat.feed.*']`).
 *
 * Mapping used:
 *   threat.feed.name keyword; threat.indicator.{type,domain} keyword; threat.indicator.port long;
 *   threat.indicator.first_seen date; threat.indicator.file.hash.md5 keyword
 *
 * Observed properties of columnar `_source` that these fixtures pin down:
 *  - the `threat` and `threat.indicator` objects do not exist; every leaf is its own dotted key
 *  - an array of indicator objects comes back as one array per leaf, in insertion order, with
 *    duplicates preserved, and with no way to recover which values belonged to the same object
 *  - a `nested`-mapped field keeps its objects, under a single dotted key
 *  - dates are normalised to millisecond precision (`...:00Z` -> `...:00.000Z`)
 */

/** `{ threat: { feed: { name }, indicator: { type, domain, port, first_seen, file: { hash: { md5 } } } } }` */
export const columnarSingleIndicatorHit: ThreatListItem = {
  _index: 'probe-col',
  _id: 'single',
  _score: null,
  _source: {
    'threat.feed.name': 'feed-a',
    'threat.indicator.domain': 'zeta.example',
    'threat.indicator.file.hash.md5': '0cc175b9c0f1b6a831c399e269772661',
    'threat.indicator.first_seen': '2026-10-01T00:00:00.000Z',
    'threat.indicator.port': 443,
    'threat.indicator.type': 'file',
  },
  sort: [2],
};

/**
 * Indexed as
 * `{ threat: { indicator: [ { type: 'zz-type', domain: 'zz.example', file: { hash: { md5: 'ffff' } } },
 *                           { type: 'aa-type', domain: 'aa.example', file: { hash: { md5: '0000' } } } ] } }`
 */
export const columnarArrayOfIndicatorsHit: ThreatListItem = {
  _index: 'probe-col',
  _id: 'array',
  _score: null,
  _source: {
    'threat.indicator.domain': ['zz.example', 'aa.example'],
    'threat.indicator.file.hash.md5': ['ffff', '0000'],
    'threat.indicator.type': ['zz-type', 'aa-type'],
  },
  sort: [1],
};

/** Indexed as `{ threat: { indicator: { type: 'url', domain: ['zz.example', 'aa.example', 'zz.example'] } } }` */
export const columnarMultiValuedLeafHit: ThreatListItem = {
  _index: 'probe-col',
  _id: 'multi',
  _score: null,
  _source: {
    'threat.indicator.domain': ['zz.example', 'aa.example', 'zz.example'],
    'threat.indicator.type': 'url',
  },
  sort: [0],
};

/**
 * Same array document as above, but with `threat.indicator` mapped as `nested`
 * (the one case where a columnar index keeps the objects).
 */
export const columnarNestedMappedHit: ThreatListItem = {
  _index: 'probe-nested',
  _id: 'nested',
  _score: null,
  _source: {
    'threat.indicator': [
      { domain: 'zz.example', type: 'zz-type' },
      { domain: 'aa.example', type: 'aa-type' },
    ],
  },
  sort: [0],
};

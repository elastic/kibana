/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { LearnedInChange } from '@kbn/nightshift-investigations-plugin/common';
import {
  carrierOf,
  changeOf,
  countByKind,
  fromRows,
  labelsFrom,
  learnedInFromParams,
  learnedInIdsOf,
  learnedInKindsOf,
  matchesLearnedIn,
  mergeChanges,
  scanRunsOf,
  splitRunIds,
  toRows,
} from './learned_in';

const scan = (id: string, change: 'created' | 'updated', at = '2026-12-09T10:00:00.000Z') =>
  ({ kind: 'scan', id, label: 'GitHub scan · 9 Dec', at, change }) as LearnedInChange;
const investigation = (id: string): LearnedInChange => ({
  kind: 'investigation',
  id,
  label: 'Checkout is failing',
  at: '2026-12-01T10:00:00.000Z',
  change: 'created',
});

describe('learned in helpers', () => {
  it('lists every run id, the latest and the investigations an older page was found in', () => {
    const carrier = { learnedIn: scan('s1', 'updated'), learnedInChanges: [scan('s0', 'created')] };
    expect(learnedInIdsOf(carrier, ['conv-1', 's1'])).toEqual(['s0', 's1', 'conv-1']);
    expect(learnedInIdsOf({})).toEqual([]);
  });

  it('reads the kinds of run, and an older page found in an investigation as one', () => {
    expect(learnedInKindsOf({ learnedInChanges: [scan('s', 'created')] })).toEqual(['scan']);
    expect(learnedInKindsOf({}, ['conv-1'])).toEqual(['investigation']);
    expect(learnedInKindsOf({})).toEqual([]);
  });

  it('says what a run did: created, updated, or nothing', () => {
    const carrier = { learnedInChanges: [scan('s1', 'created'), scan('s2', 'updated')] };
    expect(changeOf(carrier, 's1')).toBe('created');
    expect(changeOf(carrier, 's2')).toBe('updated');
    expect(changeOf(carrier, 's3')).toBeUndefined();
  });

  it('keeps created when a run that created a record changes it again, newest last', () => {
    const merged = mergeChanges(
      [scan('s1', 'created', '2026-12-09T10:00:00.000Z')],
      [scan('s1', 'updated', '2026-12-09T11:00:00.000Z'), investigation('i')]
    );
    expect(merged.map(({ id, change }) => [id, change])).toEqual([
      ['i', 'created'],
      ['s1', 'created'],
    ]);
  });

  it('names runs from the records that carry them', () => {
    const labels = labelsFrom([{ learnedInChanges: [scan('s1', 'created')] }, {}]);
    expect(labels.get('s1')).toBe('GitHub scan · 9 Dec');
  });

  it('matches by run, by kind, and by both together', () => {
    const carrier = { learnedInChanges: [scan('s1', 'created')] };
    expect(matchesLearnedIn(carrier)).toBe(true);
    expect(matchesLearnedIn(carrier, ['s1'])).toBe(true);
    expect(matchesLearnedIn(carrier, ['other'])).toBe(false);
    expect(matchesLearnedIn(carrier, [], ['scan'])).toBe(true);
    expect(matchesLearnedIn(carrier, [], ['chat'])).toBe(false);
    expect(matchesLearnedIn(carrier, ['s1'], ['chat'])).toBe(false);
    // A page with only investigation ids still matches the legacy filter.
    expect(matchesLearnedIn({}, ['conv-1'], [], ['conv-1'])).toBe(true);
    // Nothing recorded matches no run.
    expect(matchesLearnedIn({}, ['s1'])).toBe(false);
  });

  it('counts records per kind and reads a stored record', () => {
    const records = [
      carrierOf({ learned_in_changes: [scan('s1', 'created')] }),
      carrierOf({ learned_in: investigation('i') }),
      carrierOf({}),
    ];
    expect(countByKind(records)).toEqual({ investigation: 1, scan: 1, chat: 0 });
  });

  it('splits comma lists, and keeps the dropdown rows and the URL apart', () => {
    expect(splitRunIds(['a,b', 'b', ' c '])).toEqual(['a', 'b', 'c']);
    const rows = toRows(['s1', 'i1'], ['scan']);
    expect(rows).toEqual(['kind:scan', 'run:s1', 'run:i1']);
    expect(fromRows(rows)).toEqual({ kinds: ['scan'], runIds: ['s1', 'i1'] });
    expect(fromRows(['kind:nonsense']).kinds).toEqual([]);
    expect(
      learnedInFromParams(new URLSearchParams('learned_in=a,b&learned_in_kind=scan,nope'))
    ).toEqual({ runIds: ['a', 'b'], kinds: ['scan'] });
  });

  it('knows the scans connectors ran, even when no entry carries them', () => {
    const runs = scanRunsOf([
      {
        latest: { scan_id: 'es-2', label: 'Overview - Production scan · 9 Dec' },
        history: [{ scan_id: 'es-1' }],
      },
    ]);
    expect([...runs.keys()]).toEqual(['es-2', 'es-1']);
    expect(runs.get('es-2')?.label).toBe('Overview - Production scan · 9 Dec');
  });
});

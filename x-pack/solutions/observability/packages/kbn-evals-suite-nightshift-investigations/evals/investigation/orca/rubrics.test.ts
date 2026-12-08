/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { OrcaRubric } from './check_prediction';
import type { OrcaRubricsRelease } from './rubrics';
import {
  assertOrcaRubricsCover,
  getOrcaExpected,
  getOrcaRubrics,
  getOrcaRubricsHash,
  loadOrcaRubrics,
} from './rubrics';

const synthetic: Record<string, OrcaRubric> = JSON.parse(
  readFileSync(join(__dirname, '__fixtures__', 'synthetic_rubrics.json'), 'utf8')
);
const rubrics = new Map(Object.entries(synthetic));
const release: OrcaRubricsRelease = {
  uri: 'gs://bucket/orca/rubrics/v1/rubrics.json',
  rubrics: rubrics.size,
  sha256: getOrcaRubricsHash(rubrics),
};

const readerOf = (content: object) => jest.fn().mockResolvedValue(JSON.stringify(content));

describe('ORCA rubrics', () => {
  it('reads the pinned release keyed by event id, whatever the entry order', async () => {
    const read = readerOf(Object.fromEntries([...rubrics].reverse()));
    const loaded = await loadOrcaRubrics(read, release);
    expect(read).toHaveBeenCalledWith(release.uri);
    expect(new Set(loaded.keys())).toEqual(new Set(rubrics.keys()));
    expect(loaded.get('synthetic-quietFlag-on')).toEqual(synthetic['synthetic-quietFlag-on']);
  });

  it('refuses changed content or another number of rubrics', async () => {
    const [[firstId, firstRubric]] = rubrics;
    await expect(
      loadOrcaRubrics(readerOf({ ...synthetic, [firstId]: { feature_flag: 'x' } }), release)
    ).rejects.toThrow('content differs');
    // The judge prompt renders keys in file order, so the same content in another order differs.
    const reordered = Object.fromEntries(Object.entries(firstRubric).reverse());
    await expect(
      loadOrcaRubrics(readerOf({ ...synthetic, [firstId]: reordered }), release)
    ).rejects.toThrow('content differs');
    const fewer = Object.fromEntries([...rubrics].slice(1));
    await expect(loadOrcaRubrics(readerOf(fewer), release)).rejects.toThrow(
      `must hold ${rubrics.size} event ids`
    );
  });

  it('refuses a file that is not an object of rubrics', async () => {
    // Both keep the pinned count, so only the shape check can refuse them.
    const [[firstId]] = rubrics;
    const shapeError = 'must be an object of rubrics keyed by event id';
    await expect(loadOrcaRubrics(readerOf(Object.values(synthetic)), release)).rejects.toThrow(
      shapeError
    );
    await expect(
      loadOrcaRubrics(readerOf({ ...synthetic, [firstId]: 'not a rubric' }), release)
    ).rejects.toThrow(shapeError);
  });

  it('reads orca_expected only when the task has one, and refuses a malformed one', () => {
    const expected = { events: [{ event_id: 'e', root_cause: 'r', event_time: 't' }] };
    expect(getOrcaExpected({ case_id: 'private' })).toBeUndefined();
    expect(getOrcaExpected({ case_id: 'public', orca_expected: expected })).toEqual(expected);
    expect(() =>
      getOrcaExpected({
        case_id: 'broken',
        orca_expected: { events: [{ event_id: 'e', root_cause: 'r' }] },
      })
    ).toThrow('ORCA task broken has malformed orca_expected');
  });

  it('orders an incident rubrics by file name, as the verifier loads them', () => {
    const result = getOrcaRubrics(
      {
        events: ['synthetic-synthLatency-50%', 'synthetic-cartOutage-on'].map((eventId) => ({
          event_id: eventId,
          root_cause: '',
          event_time: '',
        })),
      },
      rubrics
    );
    expect('rubrics' in result && result.rubrics.map(({ feature_flag: flag }) => flag)).toEqual([
      'cartOutage',
      'synthLatency',
    ]);
  });

  it('refuses tasks whose events have no rubric before any run, and passes the rest', () => {
    const task = (caseId: string, eventIds: string[]) => ({
      metadata: {
        case_id: caseId,
        orca_expected: {
          events: eventIds.map((eventId) => ({
            event_id: eventId,
            root_cause: '',
            event_time: '',
          })),
        },
      },
    });
    const covered = task('covered', ['synthetic-cartOutage-on']);
    const control = task('control', []);
    const privateTask = { metadata: { case_id: 'private' } };
    expect(() => assertOrcaRubricsCover([covered, control, privateTask], rubrics)).not.toThrow();
    expect(() =>
      assertOrcaRubricsCover([covered, task('uncovered', ['missing-event'])], rubrics)
    ).toThrow(
      '1 ORCA tasks name events without a rubric in the pinned release:\n- uncovered: missing-event'
    );
  });
});

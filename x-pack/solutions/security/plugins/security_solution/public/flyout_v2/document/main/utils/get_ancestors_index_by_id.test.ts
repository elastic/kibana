/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { DataTableRecord } from '@kbn/discover-utils';
import { ANCESTORS, LEGACY_ANCESTORS } from '../constants/field_names';
import { getAncestorsIndexPatternById } from './get_ancestors_index_by_id';

const LOCAL_DOCUMENT_INDEX = '.alerts-security.alerts-default';
const REMOTE_DOCUMENT_INDEX = 'project-a:.internal.alerts-security.alerts-default-000001';

// `id` and `index` are scalars by contract, but an aggregating ES|QL rule that aggregates `_id` /
// `_index` (e.g. `SAMPLE(_id, 10)`) stores arrays in them, so the helper must tolerate both shapes.
interface AncestorEntry {
  id?: string | string[];
  index?: string | string[];
}

const makeHit = ({
  ancestors,
  legacyAncestors,
  ruleType,
}: {
  ancestors?: AncestorEntry[];
  legacyAncestors?: AncestorEntry[];
  ruleType?: string;
}): DataTableRecord =>
  ({
    id: '1',
    raw: {
      _source: {
        ...(ancestors ? { [ANCESTORS]: ancestors } : {}),
        ...(legacyAncestors ? { [LEGACY_ANCESTORS]: legacyAncestors } : {}),
      },
    },
    flattened: ruleType ? { 'kibana.alert.rule.type': [ruleType] } : {},
  }) as unknown as DataTableRecord;

describe('getAncestorsIndexPatternById', () => {
  it('maps a single ancestor id to its index', () => {
    const hit = makeHit({ ancestors: [{ id: 'ancestor-1', index: '.ds-logs-source-1' }] });

    expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
      'ancestor-1': '.ds-logs-source-1',
    });
  });

  it('maps each ancestor id to its own index', () => {
    const hit = makeHit({
      ancestors: [
        { id: 'ancestor-1', index: '.ds-logs-source-1' },
        { id: 'ancestor-2', index: '.internal.alerts-security.alerts-default' },
      ],
    });

    expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
      'ancestor-1': '.ds-logs-source-1',
      'ancestor-2': '.internal.alerts-security.alerts-default',
    });
  });

  // Regression for kibana #288207: an EQL sequence alert interleaves depth-0 events (real index)
  // with depth-1 `signal` legs (empty index). Reading the paired objects keeps each event mapped to
  // its own index; a positional align of the flattened arrays would pair `evt-outside` with the
  // first index (`logs-inside`) once the empty signal indices are dropped.
  it('pairs each source event with its own index for an EQL sequence alert', () => {
    const hit = makeHit({
      ancestors: [
        { id: 'evt-inside', index: 'logs-inside' },
        { id: 'sig-1', index: '' },
        { id: 'evt-outside', index: 'myidx-outside' },
        { id: 'sig-2', index: '' },
      ],
    });

    expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
      'evt-inside': 'logs-inside',
      'evt-outside': 'myidx-outside',
    });
  });

  it('maps ancestor ids from the legacy signal.ancestors field', () => {
    const hit = makeHit({ legacyAncestors: [{ id: 'ancestor-1', index: '.ds-logs-source-1' }] });

    expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
      'ancestor-1': '.ds-logs-source-1',
    });
  });

  it('merges ancestor ids from both the current and legacy fields', () => {
    const hit = makeHit({
      ancestors: [{ id: 'ancestor-1', index: '.ds-logs-source-1' }],
      legacyAncestors: [{ id: 'ancestor-2', index: '.ds-logs-source-2' }],
    });

    expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
      'ancestor-1': '.ds-logs-source-1',
      'ancestor-2': '.ds-logs-source-2',
    });
  });

  it('returns an empty map for threshold rules to avoid linking the synthetic ancestor', () => {
    const hit = makeHit({
      ruleType: 'threshold',
      ancestors: [{ id: 'fake-ancestor', index: '.ds-logs-source-1' }],
    });

    expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({});
  });

  it('skips ancestors that have no index', () => {
    const hit = makeHit({
      ancestors: [
        { id: 'ancestor-1', index: '.ds-logs-source-1' },
        { id: 'ancestor-2', index: '' },
        { id: 'ancestor-3' },
      ],
    });

    expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
      'ancestor-1': '.ds-logs-source-1',
    });
  });

  // Regression: an aggregating ES|QL rule using `SAMPLE(_id, n)` / `SAMPLE(_index, n)`
  // stores arrays in `kibana.alert.ancestors[].id` / `.index`. The sampled ids and indices are
  // independent, so they cannot be paired; the helper must not throw (`index.startsWith is not a
  // function`). Callers open the ancestor by pattern, so each id is mapped to the entry's distinct
  // indices as a comma-separated list instead of being paired with an index by position.
  describe('when an ancestor holds multi-valued id / index (aggregating ES|QL alert)', () => {
    it('does not throw and maps every id to the single distinct index', () => {
      const hit = makeHit({
        ancestors: [
          {
            id: ['evt-1', 'evt-2'],
            index: ['.ds-logs-test.fw-default-000001', '.ds-logs-test.fw-default-000001'],
          },
        ],
      });

      expect(() => getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).not.toThrow();
      expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
        'evt-1': '.ds-logs-test.fw-default-000001',
        'evt-2': '.ds-logs-test.fw-default-000001',
      });
    });

    it('maps every id to all the distinct indices, without pairing them by position', () => {
      const hit = makeHit({
        ancestors: [
          {
            id: ['evt-1', 'evt-2'],
            index: ['.ds-logs-test.fw-default-000001', '.ds-logs-test.fw3-default-000001'],
          },
        ],
      });

      expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
        'evt-1': '.ds-logs-test.fw-default-000001,.ds-logs-test.fw3-default-000001',
        'evt-2': '.ds-logs-test.fw-default-000001,.ds-logs-test.fw3-default-000001',
      });
    });

    it('maps every id when only the id is an array', () => {
      const hit = makeHit({
        ancestors: [{ id: ['evt-1', 'evt-2'], index: '.ds-logs-source-1' }],
      });

      expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
        'evt-1': '.ds-logs-source-1',
        'evt-2': '.ds-logs-source-1',
      });
    });

    it('treats single-element arrays like scalars', () => {
      const hit = makeHit({
        ancestors: [{ id: ['evt-1'], index: ['.ds-logs-source-1'] }],
      });

      expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
        'evt-1': '.ds-logs-source-1',
      });
    });

    it('skips the entry when the index list is empty', () => {
      const hit = makeHit({ ancestors: [{ id: ['evt-1', 'evt-2'], index: [] }] });

      expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({});
    });

    it('keeps the well-formed ancestors next to a multi-valued one', () => {
      const hit = makeHit({
        ancestors: [
          { id: ['evt-1', 'evt-2'], index: ['.ds-a', '.ds-b'] },
          { id: 'evt-3', index: '.ds-logs-source-3' },
        ],
      });

      expect(getAncestorsIndexPatternById(hit, LOCAL_DOCUMENT_INDEX)).toEqual({
        'evt-1': '.ds-a,.ds-b',
        'evt-2': '.ds-a,.ds-b',
        'evt-3': '.ds-logs-source-3',
      });
    });

    it('qualifies each index when the alert lives in a remote project', () => {
      const hit = makeHit({
        ancestors: [{ id: ['evt-1', 'evt-2'], index: ['.ds-a', '.ds-b'] }],
      });

      expect(getAncestorsIndexPatternById(hit, REMOTE_DOCUMENT_INDEX)).toEqual({
        'evt-1': 'project-a:.ds-a,project-a:.ds-b',
        'evt-2': 'project-a:.ds-a,project-a:.ds-b',
      });
    });
  });

  it('returns an empty map when there are no ancestors', () => {
    expect(getAncestorsIndexPatternById(makeHit({}), LOCAL_DOCUMENT_INDEX)).toEqual({});
  });

  it('qualifies ancestor indices with the linked-project prefix when the alert lives in a remote project', () => {
    const hit = makeHit({
      ancestors: [
        { id: 'ancestor-1', index: '.ds-logs-source-1' },
        { id: 'ancestor-2', index: '.internal.alerts-security.alerts-default' },
      ],
    });

    expect(getAncestorsIndexPatternById(hit, REMOTE_DOCUMENT_INDEX)).toEqual({
      'ancestor-1': 'project-a:.ds-logs-source-1',
      'ancestor-2': 'project-a:.internal.alerts-security.alerts-default',
    });
  });

  it('leaves an already-qualified ancestor index unchanged when the alert lives in a remote project', () => {
    const hit = makeHit({
      ancestors: [{ id: 'ancestor-1', index: 'project-a:.ds-logs-source-1' }],
    });

    expect(getAncestorsIndexPatternById(hit, REMOTE_DOCUMENT_INDEX)).toEqual({
      'ancestor-1': 'project-a:.ds-logs-source-1',
    });
  });
});

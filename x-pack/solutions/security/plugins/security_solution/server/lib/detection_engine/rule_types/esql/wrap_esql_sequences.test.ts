/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { FetchedDocument } from './fetch_source_documents';
import {
  buildSequencesFromEsqlRows,
  isEqlSequenceResponse,
  getCompleteSequences,
} from './wrap_esql_sequences';

const buildDocument = (id: string): FetchedDocument => ({
  _id: id,
  _index: 'logs',
  _version: 1,
  _source: { host: { name: 'host-a' } },
  fields: undefined,
});
const sourceDocuments = { a: [buildDocument('a')], b: [buildDocument('b')] };

describe('isEqlSequenceResponse', () => {
  const columns = [{ name: '_sequence' }, { name: '_id' }];

  it('is true for the response of an EQL sequence query', () => {
    expect(isEqlSequenceResponse({ isEqlQuery: true, columns })).toBe(true);
  });

  it('is false if the query does not use the EQL command', () => {
    expect(isEqlSequenceResponse({ isEqlQuery: false, columns })).toBe(false);
  });

  it('is false without the _sequence column', () => {
    expect(isEqlSequenceResponse({ isEqlQuery: true, columns: [{ name: '_id' }] })).toBe(false);
  });
});

describe('buildSequencesFromEsqlRows', () => {
  it('starts a new sequence when _sequence changes', () => {
    const sequences = buildSequencesFromEsqlRows({
      rows: [
        { _id: 'a', _index: 'logs', _sequence: 0, _sequence_stage: 0, _join_keys: 'host-a' },
        { _id: 'b', _index: 'logs', _sequence: 0, _sequence_stage: 1, _join_keys: 'host-a' },
        { _id: 'b', _index: 'logs', _sequence: 1, _sequence_stage: 0, _join_keys: ['host-a', 'x'] },
        { _id: 'c', _index: 'logs', _sequence: 1, _sequence_stage: 1, _join_keys: ['host-a', 'x'] },
      ],
      sourceDocuments,
    });

    expect(sequences.map(({ join_keys: joinKeys }) => joinKeys)).toEqual([
      ['host-a'],
      ['host-a', 'x'],
    ]);
    expect(sequences.map(({ events }) => events.map(({ _id }) => _id))).toEqual([
      ['a', 'b'],
      ['b', 'c'],
    ]);
  });

  it('gives an event that is part of two sequences a source of its own in each', () => {
    const [first, second] = buildSequencesFromEsqlRows({
      rows: [
        { _id: 'b', _index: 'logs', _sequence: 0, _sequence_stage: 0 },
        { _id: 'b', _index: 'logs', _sequence: 1, _sequence_stage: 0 },
      ],
      sourceDocuments,
    });

    expect(first.join_keys).toEqual([]);
    expect(first.events[0]._source).toEqual({ host: { name: 'host-a' } });
    expect(first.events[0]._source).not.toBe(second.events[0]._source);
  });

  it('uses the columns of the row when the source document was not fetched', () => {
    const [{ events }] = buildSequencesFromEsqlRows({
      rows: [{ _id: 'c', _index: 'logs', _sequence: 0, _sequence_stage: 0, 'host.name': 'host-c' }],
      sourceDocuments,
    });

    expect(events).toEqual([
      { _id: 'c', _index: 'logs', _source: { 'host.name': 'host-c' }, fields: undefined },
    ]);
  });

  it('marks a row without an _id as a missing event', () => {
    const [{ events }] = buildSequencesFromEsqlRows({
      rows: [{ _sequence: 0, _sequence_stage: 0 }],
      sourceDocuments,
    });

    expect(events).toEqual([{ _id: '', _index: '', _source: {}, missing: true }]);
  });
});

describe('buildSequencesFromEsqlRows with commands after the EQL command', () => {
  it('puts rows that were sorted by a later command back in sequence and stage order', () => {
    const sequences = buildSequencesFromEsqlRows({
      rows: [
        { _id: 'c', _index: 'logs', _sequence: 1, _sequence_stage: 1 },
        { _id: 'b', _index: 'logs', _sequence: 0, _sequence_stage: 1 },
        { _id: 'b', _index: 'logs', _sequence: 1, _sequence_stage: 0 },
        { _id: 'a', _index: 'logs', _sequence: 0, _sequence_stage: 0 },
      ],
      sourceDocuments,
    });

    expect(sequences.map(({ events }) => events.map(({ _id }) => _id))).toEqual([
      ['a', 'b'],
      ['b', 'c'],
    ]);
  });

  it('keeps a column a later command computed, and leaves the fields of the document as they are', () => {
    const [{ events }] = buildSequencesFromEsqlRows({
      rows: [
        {
          _id: 'a',
          _index: 'logs',
          _sequence: 0,
          _sequence_stage: 0,
          'host.name': 'host-a',
          'host.name.keyword': 'host-a',
          suppression_key: 'HOST-A',
        },
      ],
      sourceDocuments: {
        a: [
          {
            ...buildDocument('a'),
            fields: { 'host.name': ['host-a'], 'host.name.keyword': ['host-a'] },
          },
        ],
      },
    });

    expect(events[0]._source).toEqual({ host: { name: 'host-a' }, suppression_key: 'HOST-A' });
  });

  it('takes the value a later command gave to a field of the document', () => {
    const [{ events }] = buildSequencesFromEsqlRows({
      rows: [{ _id: 'a', _index: 'logs', _sequence: 0, _sequence_stage: 0, 'host.name': 'shared' }],
      sourceDocuments: { a: [{ ...buildDocument('a'), fields: { 'host.name': ['host-a'] } }] },
    });

    expect(events[0]._source).toEqual({ 'host.name': 'shared' });
  });
});

describe('getCompleteSequences', () => {
  const buildSequences = (...stages: number[][]) =>
    buildSequencesFromEsqlRows({
      rows: stages.flatMap((sequenceStages, sequence) =>
        sequenceStages.map((stage) => ({
          _id: `${sequence}-${stage}`,
          _index: 'logs',
          _sequence: sequence,
          _sequence_stage: stage,
        }))
      ),
      sourceDocuments,
    });
  const getIds = (sequences: ReturnType<typeof buildSequences>) =>
    sequences.map(({ events }) => events.map(({ _id }) => _id));

  it('leaves out a last sequence whose rows were cut off', () => {
    expect(getIds(getCompleteSequences(buildSequences([0, 1, 2], [0, 1])))).toEqual([
      ['0-0', '0-1', '0-2'],
    ]);
  });

  it('leaves out an earlier sequence that lost rows to a later command', () => {
    expect(getIds(getCompleteSequences(buildSequences([1], [0, 1])))).toEqual([['1-0', '1-1']]);
  });

  it('keeps all sequences when they are complete', () => {
    expect(getCompleteSequences(buildSequences([0, 1], [0, 1]))).toHaveLength(2);
    expect(getCompleteSequences([])).toEqual([]);
  });
});

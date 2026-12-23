/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  InvalidAgentAnswerError,
  dropDuplicateProposals,
  parseProposedSources,
} from './discover_sources';

const source = (title: string, esql: string) => ({ title, esql, tags: ['logs'] });

describe('parseProposedSources', () => {
  it('reads the JSON object from an answer wrapped in prose and a code fence', () => {
    const answer =
      'Here you go:\n```json\n' +
      JSON.stringify({
        sources: [source('Nginx', 'FROM kbn-data-forge-fake_stack.nginx_proxy-*')],
      }) +
      '\n```';

    expect(parseProposedSources(answer).proposals).toEqual([
      {
        title: 'Nginx',
        description: undefined,
        tags: ['logs'],
        esql: 'FROM kbn-data-forge-fake_stack.nginx_proxy-*',
      },
    ]);
  });

  it('refuses system indices, Nightshift indices and queries without a FROM clause', () => {
    const answer = JSON.stringify({
      sources: [
        source('Internal', 'FROM .kibana_task_manager'),
        source('Own data', 'FROM logs-nightshift-*'),
        source('Excluded pattern', 'FROM logs-*,-.internal'),
        source('No source', 'ROW a = 1'),
        source('Fine', 'FROM metrics-*'),
      ],
    });

    const { proposals, invalid } = parseProposedSources(answer);

    expect(proposals.map(({ title }) => title)).toEqual(['Fine']);
    expect(invalid.map(({ title }) => title)).toEqual([
      'Internal',
      'Own data',
      'Excluded pattern',
      'No source',
    ]);
  });

  it('reports an entry that is not a source without dropping the others', () => {
    const answer = JSON.stringify({
      sources: [{ title: 'No query' }, source('Fine', 'FROM logs-*')],
    });

    const { proposals, invalid } = parseProposedSources(answer);

    expect(proposals).toHaveLength(1);
    expect(invalid).toEqual([{ title: 'No query', reason: expect.any(String) }]);
  });

  it.each(['I could not find any data.', '{"sources": "none"}', '{broken json}'])(
    'throws for an answer that has no source list: %s',
    (answer) => {
      expect(() => parseProposedSources(answer)).toThrow(InvalidAgentAnswerError);
    }
  );
});

describe('dropDuplicateProposals', () => {
  const existing = [{ title: 'All logs', esql: 'FROM logs*' }];

  it('drops proposals that repeat an existing query or title, and repeats among the proposals', () => {
    const { fresh, duplicateCount } = dropDuplicateProposals(
      [
        { ...source('Logs again', 'from   logs*'), tags: [] },
        { ...source('all logs', 'FROM other-*'), tags: [] },
        { ...source('Metrics', 'FROM metrics-*'), tags: [] },
        { ...source('Metrics twice', 'FROM metrics-*'), tags: [] },
      ],
      existing
    );

    expect(fresh.map(({ title }) => title)).toEqual(['Metrics']);
    expect(duplicateCount).toBe(3);
  });
});

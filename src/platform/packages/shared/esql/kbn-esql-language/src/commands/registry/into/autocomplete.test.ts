/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { expectSuggestions, suggest } from '../../../__tests__/commands/autocomplete';
import { mockContext } from '../../../__tests__/commands/context_fixtures';
import { autocomplete } from './autocomplete';

const complete = (query: string, expected: string[]) =>
  expectSuggestions(query, expected, mockContext, 'into', undefined, autocomplete);

describe('INTO autocomplete', () => {
  it('suggests sources for the destination', async () => {
    const suggestions = await suggest(
      'FROM index | INTO ',
      mockContext,
      'into',
      undefined,
      autocomplete
    );
    const visibleSources = (mockContext.sources ?? []).filter(({ hidden }) => !hidden);

    expect(visibleSources.length).toBeGreaterThan(0);
    expect(suggestions.map(({ label }) => label)).toEqual(
      expect.arrayContaining(visibleSources.map(({ name }) => name))
    );
    expect(suggestions.every(({ text }) => text.endsWith(' '))).toBe(true);
  });

  it('leaves remote sources and integrations out of the destination', async () => {
    const context = {
      ...mockContext,
      sources: [
        { name: 'local-index', hidden: false },
        { name: 'cluster_one:remote-index', hidden: false },
        {
          name: 'nginx',
          hidden: false,
          type: 'Integration',
          dataStreams: [{ name: 'logs-nginx.access-*' }],
        },
      ],
    };
    const suggestions = await suggest(
      'FROM index | INTO ',
      context,
      'into',
      undefined,
      autocomplete
    );

    expect(suggestions.map(({ label }) => label)).toEqual(['local-index']);
  });

  it('suggests only WITH after the destination, since INTO is the last command', async () => {
    await complete('FROM index | INTO dest ', ['WITH { $0 }']);
  });

  it('suggests a config placeholder after WITH', async () => {
    await complete('FROM index | INTO dest WITH ', ['{ $0 }']);
  });

  it('suggests option names inside the map', async () => {
    await complete('FROM index | INTO dest WITH { ', [
      '"collisions": "$0"',
      '"refresh": ',
      '"keep_going": ',
    ]);
  });

  it('suggests collisions values', async () => {
    await complete('FROM index | INTO dest WITH { "collisions": ', [
      '"abort"',
      '"replace"',
      '"keep"',
    ]);
  });

  it('suggests nothing after the complete command', async () => {
    await complete('FROM index | INTO dest WITH { "refresh": false } ', []);
  });
});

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
  it('suggests sources for the destination, each followed by a single space', async () => {
    const context = {
      ...mockContext,
      sources: [
        { name: 'logs-app', hidden: false },
        { name: 'metrics-app', hidden: false },
      ],
    };
    const suggestions = await suggest(
      'FROM index | INTO ',
      context,
      'into',
      undefined,
      autocomplete
    );

    expect(suggestions.map(({ label, text }) => [label, text])).toEqual([
      ['logs-app', 'logs-app '],
      ['metrics-app', 'metrics-app '],
    ]);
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

  it.each(['W', 'WI', 'WIT'])('keeps suggesting WITH while %s is typed', async (typed) => {
    await complete(`FROM index | INTO dest ${typed}`, ['WITH { $0 }']);
  });

  it('suggests a config placeholder after WITH', async () => {
    await complete('FROM index | INTO dest WITH ', ['{ $0 }']);
  });

  it('keeps the typed WITH and adds the space before the placeholder when the cursor is right after it', async () => {
    await complete('FROM index | INTO dest WITH', ['WITH { $0 }']);
  });

  it('suggests option names inside the map', async () => {
    await complete('FROM index | INTO dest WITH { ', [
      '"collisions": "$0"',
      '"refresh": ',
      '"keep_going": ',
    ]);
  });

  it('suggests the unused options after a value that contains a closing brace', async () => {
    await complete('FROM index | INTO dest WITH { "collisions": "}", ', [
      '"refresh": ',
      '"keep_going": ',
    ]);
  });

  it('matches option names case-insensitively', async () => {
    await complete('FROM index | INTO dest WITH { "COLLISIONS": ', [
      '"abort"',
      '"replace"',
      '"keep"',
    ]);
    await complete('FROM index | INTO dest WITH { "REFRESH": true, ', [
      '"collisions": "$0"',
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

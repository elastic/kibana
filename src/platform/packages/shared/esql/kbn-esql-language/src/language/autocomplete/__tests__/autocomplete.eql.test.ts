/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */
import { setup } from './helpers';

// The cursor is resolved to the EQL command by the autocomplete engine, also inside subqueries.
describe('EQL command autocomplete', () => {
  it('does not suggest the hidden EQL command', async () => {
    const { suggest } = await setup();

    expect((await suggest('/')).map(({ text }) => text)).not.toContain('EQL ');
    expect((await suggest('FROM index, (/')).map(({ text }) => text)).not.toContain('(EQL $0)');
  });

  it.each([
    ['at the start of the query', 'EQL /'],
    ['in a FROM subquery', 'FROM index, (EQL /'],
    ['in an IN subquery', 'FROM index | WHERE keywordField IN (EQL /'],
  ])('suggests the sources %s', async (_, query) => {
    const { suggest } = await setup();
    const suggestedTexts = (await suggest(query)).map(({ text }) => text);

    expect(suggestedTexts).toEqual(expect.arrayContaining(['index', 'otherIndex']));
  });

  it.each([
    ['at the start of the query', 'EQL index "any where true" /'],
    ['in a FROM subquery', 'FROM index, (EQL index "any where true" /'],
  ])('suggests WITH with size after the query string %s', async (_, query) => {
    const { suggest } = await setup();
    const suggestedTexts = (await suggest(query)).map(({ text }) => text);

    expect(suggestedTexts).toEqual(expect.arrayContaining(['METADATA ', 'WITH { "size": $0 }']));
  });

  it('suggests nothing inside the EQL query string', async () => {
    const { suggest } = await setup();

    expect(await suggest('EQL index "process where /')).toEqual([]);
  });
});

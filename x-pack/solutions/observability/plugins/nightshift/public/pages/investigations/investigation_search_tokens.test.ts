/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { buildSearchSuggestions, parseSearchTokens } from './investigation_search_tokens';

const teams = [
  { value: 'commerce', label: 'Commerce' },
  { value: 'fulfillment', label: 'Fulfillment' },
];
const services = [
  { value: 'cart', label: 'cart' },
  { value: 'checkout-api', label: 'checkout-api' },
];

describe('parseSearchTokens', () => {
  it('takes column filters out of the text and keeps the rest to search', () => {
    expect(
      parseSearchTokens('timeout responsible:commerce causal:"db" impacted-service:cart')
    ).toEqual({
      text: 'timeout',
      filters: { responsible: ['commerce'], causal: ['db'], impactedService: ['cart'] },
    });
  });

  it('leaves an unknown key in the text', () => {
    expect(parseSearchTokens('owner:bob')).toEqual({ text: 'owner:bob', filters: {} });
  });
});

describe('buildSearchSuggestions', () => {
  const run = (input: string, active = {}) =>
    buildSearchSuggestions({ input, teams, services, active });

  it('offers matching keys while one is being typed', () => {
    const keys = run('resp').filter(({ type }) => type === 'key');

    expect(keys.map(({ label }) => label)).toEqual(['responsible:']);
  });

  it('offers the teams for a team key and the services for a service key', () => {
    expect(run('responsible:com').map(({ value }) => value)).toEqual(['commerce']);
    expect(run('causal:').map(({ value }) => value)).toEqual(['cart', 'checkout-api']);
    expect(run('impacted-service:che').map(({ value }) => value)).toEqual(['checkout-api']);
  });

  it('offers a name under every column it can filter', () => {
    const values = run('comm').filter(({ type }) => type === 'value');

    expect(values.map(({ key }) => key.key)).toEqual(['responsible', 'impactedTeam']);
  });

  it('does not offer a value already picked, nor anything for an unknown key or nothing typed', () => {
    expect(run('responsible:', { responsible: ['commerce'] }).map(({ value }) => value)).toEqual([
      'fulfillment',
    ]);
    expect(run('owner:c')).toEqual([]);
    expect(run('')).toEqual([]);
    expect(run('timeout ')).toEqual([]);
  });
});

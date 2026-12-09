/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  aliasName,
  exactMatchReason,
  isGenericName,
  isSignificantToken,
  normalizeEntityName,
} from './entity_name';

const keyOf = (name: string) => normalizeEntityName(name).key;

describe('normalizeEntityName', () => {
  it.each([
    ['Checkout API (prod)', 'checkout-api'],
    ['checkout-api', 'checkout-api'],
    ['prod-checkout-api', 'checkout-api'],
    ['elastic/checkout-api', 'checkout-api'],
    ['Checkout_API', 'checkout-api'],
    ['checkout.api', 'checkout-api'],
    ['  CHECKOUT   API  ', 'checkout-api'],
    ['checkout-api-staging', 'checkout-api'],
    ['checkout api [Staging]', 'checkout-api'],
    ['checkout-api (EU)', 'checkout-api'],
    ['us-checkout-api-prod', 'checkout-api'],
    ['Platform Billing', 'platform-billing'],
    ['platform-billing', 'platform-billing'],
    ['elastic/platform-billing', 'platform-billing'],
    ['Platform Billing Team', 'platform-billing'],
    ['Checkout Service', 'checkout'],
    ['Café Orders', 'cafe-orders'],
    ['Zürich Payments', 'zurich-payments'],
  ])('%s -> %s', (name, key) => {
    expect(keyOf(name)).toBe(key);
  });

  it('keeps environment words that are not at an edge, and a name that is only one', () => {
    expect(keyOf('payments-eu-gateway')).toBe('payments-eu-gateway');
    expect(keyOf('prod')).toBe('prod');
    expect(keyOf('(prod)')).toBe('');
  });

  it('keeps brackets that are not an environment as words', () => {
    expect(keyOf('Checkout (legacy)')).toBe('checkout-legacy');
  });

  it('keeps a noise word when it is all there is', () => {
    expect(keyOf('Service')).toBe('service');
    expect(keyOf('The Team')).toBe('the-team');
  });

  it('returns tokens and a compact form, and nothing for empty input', () => {
    expect(normalizeEntityName('Check-Out API')).toMatchObject({
      tokens: ['check', 'out', 'api'],
      compact: 'checkoutapi',
    });
    expect(normalizeEntityName(undefined)).toMatchObject({ key: '', tokens: [], compact: '' });
    expect(normalizeEntityName('   ')).toMatchObject({ key: '' });
  });

  it('says what it ignored', () => {
    expect(normalizeEntityName('elastic/prod-checkout-api').ignored).toEqual({
      org: 'elastic',
      environments: ['prod'],
      noise: [],
    });
  });

  it('does not take a slash with spaces around it as an org prefix', () => {
    expect(keyOf('Payments / Billing')).toBe('payments-billing');
  });
});

describe('tokens and generic names', () => {
  it('only long, specific words carry a match', () => {
    expect(isSignificantToken('checkout')).toBe(true);
    expect(isSignificantToken('api')).toBe(false);
    expect(isSignificantToken('cart')).toBe(true);
    expect(isSignificantToken('ops')).toBe(false);
    expect(isSignificantToken('platform')).toBe(false);
    expect(isSignificantToken('service')).toBe(false);
    expect(isSignificantToken('prod')).toBe(false);
  });

  it('a name of only generic or tiny words is generic', () => {
    expect(isGenericName(['api'])).toBe(true);
    expect(isGenericName(['web', 'ui'])).toBe(true);
    expect(isGenericName(['checkout', 'api'])).toBe(false);
    expect(isGenericName([])).toBe(true);
  });
});

describe('aliasName', () => {
  it('drops the source a stored alias starts with', () => {
    expect(aliasName('PagerDuty: Checkout API')).toBe('Checkout API');
    expect(aliasName('checkout-api')).toBe('checkout-api');
    expect(aliasName('elastic/checkout-api')).toBe('elastic/checkout-api');
  });
});

describe('exactMatchReason', () => {
  it('names what was ignored', () => {
    expect(exactMatchReason('Checkout API (prod)', 'checkout-api')).toBe(
      'Names match after ignoring prod, case and dash differences'
    );
    expect(exactMatchReason('elastic/platform-billing', 'platform-billing')).toBe(
      'Names match after ignoring the org prefix'
    );
    expect(exactMatchReason('Platform Billing', 'platform-billing')).toBe(
      'Names match after ignoring case and dash differences'
    );
    expect(exactMatchReason('checkout', 'checkout')).toBe('Names match');
  });
});

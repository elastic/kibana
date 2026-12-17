/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { decodeJourneyStep, encodeJourneyStep, type JourneyStep } from './journeys';

describe('journey steps', () => {
  it.each<JourneyStep>([
    { type: 'page', key: '/checkout' },
    { type: 'page', key: 'https://shop.test:8080/a' },
    { type: 'click', key: 'button#buy:not(.disabled)' },
    { type: 'action', key: 'add_to_cart' },
  ])('reads back %p, colons in its key included', (step) => {
    expect(decodeJourneyStep(encodeJourneyStep(step))).toEqual(step);
  });

  it.each(['/checkout', 'screen:/home', 'page:', 'page:   ', ':/home'])(
    'reads %p as no step',
    (value) => {
      expect(decodeJourneyStep(value)).toBeUndefined();
    }
  );
});

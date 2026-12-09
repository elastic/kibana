/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { splitServices } from '../../common/ownership';
import { applyOwnership } from './apply_ownership';
import { serviceNamesFromSubjects } from './recorder_ownership';

describe('splitServices', () => {
  it('turns ["payment, email", "cart"] into separate services', () => {
    expect(splitServices(['payment, email', 'cart'])).toEqual(['payment', 'email', 'cart']);
  });

  it('trims, lower-cases and drops empties and duplicates', () => {
    expect(splitServices([' Payment ,, EMAIL', 'payment', ''])).toEqual(['payment', 'email']);
    expect(splitServices(undefined)).toEqual([]);
  });
});

describe('services read from investigations', () => {
  it('splits a service.name rule tag holding a comma list', () => {
    expect(
      serviceNamesFromSubjects([{ snapshot: { rule_tags: ['service.name:payment, Email'] } }])
    ).toEqual(['payment', 'email']);
  });

  it('records split services on the investigation, including ones stored joined', async () => {
    const patchMetadata = jest.fn();
    await applyOwnership({
      conversations: {
        get: async () => ({ metadata: { services: ['payment, email'] } }),
        patchMetadata,
      },
      conversationId: 'c1',
      subjectServices: ['cart, payment'],
      teams: [],
    });

    expect(patchMetadata).toHaveBeenCalledWith(
      'c1',
      expect.objectContaining({ services: ['cart', 'payment', 'email'] })
    );
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { canRunStoredQueries } from './permissions';

describe('permissions', () => {
  describe('canRunStoredQueries', () => {
    it('should allow a user with runSavedQueries only', () => {
      expect(canRunStoredQueries({ runSavedQueries: true, writeLiveQueries: false })).toBe(true);
    });

    it('should allow a user with writeLiveQueries only', () => {
      expect(canRunStoredQueries({ runSavedQueries: false, writeLiveQueries: true })).toBe(true);
    });

    it('should deny a user with neither privilege', () => {
      expect(canRunStoredQueries({ runSavedQueries: false, writeLiveQueries: false })).toBe(false);
    });

    it('should deny when capabilities are missing', () => {
      expect(canRunStoredQueries({})).toBe(false);
    });
  });
});

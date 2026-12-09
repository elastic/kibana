/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  validateAlertAssigneesArrays,
  validateAlertAssigneesCount,
  validateAlertTagsArrays,
} from './validate_alert_arrays';
import { MAX_ASSIGNEES_PER_OPERATION } from '../../../../../../common/workflows/triggers';

const userIds = (count: number): string[] =>
  Array.from({ length: count }, (_unused, index) => `user-${index}`);

describe('signals route helpers', () => {
  describe('validateAlertTagsArrays', () => {
    it('returns no errors for a valid request', () => {
      expect(
        validateAlertTagsArrays({ tags_to_add: ['tag1'], tags_to_remove: ['tag2'] }, ['id1'])
      ).toEqual([]);
    });

    it('returns an error when no ids are provided', () => {
      expect(
        validateAlertTagsArrays({ tags_to_add: ['tag1'], tags_to_remove: [] }, [])
      ).toHaveLength(1);
    });

    it('returns an error when a tag is both added and removed', () => {
      expect(
        validateAlertTagsArrays({ tags_to_add: ['tag1'], tags_to_remove: ['tag1'] }, ['id1'])
      ).toHaveLength(1);
    });
  });

  describe('validateAlertAssigneesArrays', () => {
    it('returns no errors for a valid request', () => {
      expect(validateAlertAssigneesArrays({ add: ['user1'], remove: ['user2'] })).toEqual([]);
    });

    it('returns an error when an assignee is both added and removed', () => {
      expect(validateAlertAssigneesArrays({ add: ['user1'], remove: ['user1'] })).toHaveLength(1);
    });
  });

  describe('validateAlertAssigneesCount', () => {
    it('accepts lists at the limit', () => {
      expect(
        validateAlertAssigneesCount({
          add: userIds(MAX_ASSIGNEES_PER_OPERATION),
          remove: userIds(MAX_ASSIGNEES_PER_OPERATION),
        })
      ).toBeUndefined();
    });

    it('rejects an add list over the limit', () => {
      // The prefetch builds one query clause for each assignee to add, so an unrestrained list can
      // pass the clause limit of Elasticsearch and lose the trigger event.
      expect(
        validateAlertAssigneesCount({ add: userIds(MAX_ASSIGNEES_PER_OPERATION + 1), remove: [] })
      ).toBe(`A request can add or remove at most ${MAX_ASSIGNEES_PER_OPERATION} assignees.`);
    });

    it('rejects a remove list over the limit', () => {
      // The update script holds the list as a parameter and runs it against every matched alert, so
      // the cost of one request grows with the list on each alert.
      expect(
        validateAlertAssigneesCount({ add: [], remove: userIds(MAX_ASSIGNEES_PER_OPERATION + 1) })
      ).toBe(`A request can add or remove at most ${MAX_ASSIGNEES_PER_OPERATION} assignees.`);
    });
  });
});

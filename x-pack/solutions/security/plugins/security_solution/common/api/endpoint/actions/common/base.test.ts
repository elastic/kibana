/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  RESPONSE_ACTION_ALERT_IDS_MAX_SIZE,
  RESPONSE_ACTION_CASE_IDS_MAX_SIZE,
  RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE,
  RESPONSE_ACTION_ID_MAX_LENGTH,
} from '../../../../endpoint/service/response_actions/constants';
import { NoParametersRequestSchema } from './base';

const ids = (count: number, length = 5): string[] =>
  Array.from({ length: count }, (_, i) => String(i).padStart(length, 'x'));

describe('response action base request schema', () => {
  describe('named bounds', () => {
    it('should have fixed values', () => {
      expect(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE).toBe(250);
      expect(RESPONSE_ACTION_ALERT_IDS_MAX_SIZE).toBe(50);
      expect(RESPONSE_ACTION_CASE_IDS_MAX_SIZE).toBe(50);
      expect(RESPONSE_ACTION_ID_MAX_LENGTH).toBe(256);
    });
  });

  describe('NoParametersRequestSchema.body.validate', () => {
    const validate = (body: object) => NoParametersRequestSchema.body.validate(body);

    it('should accept 250 endpoint ids and reject 251', () => {
      expect(() => validate({ endpoint_ids: ids(250) })).not.toThrow();
      expect(() => validate({ endpoint_ids: ids(251) })).toThrow();
    });

    it('should accept 50 alert ids and reject 51', () => {
      expect(() => validate({ endpoint_ids: ['a'], alert_ids: ids(50) })).not.toThrow();
      expect(() => validate({ endpoint_ids: ['a'], alert_ids: ids(51) })).toThrow();
    });

    it('should accept 50 case ids and reject 51', () => {
      expect(() => validate({ endpoint_ids: ['a'], case_ids: ids(50) })).not.toThrow();
      expect(() => validate({ endpoint_ids: ['a'], case_ids: ids(51) })).toThrow();
    });

    it('should accept a 256 character id and reject 257', () => {
      expect(() => validate({ endpoint_ids: ['a'.repeat(256)] })).not.toThrow();
      expect(() => validate({ endpoint_ids: ['a'.repeat(257)] })).toThrow();
    });
  });
});

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ENDPOINT_ROUTE_ERROR_CODES } from '../../../errors';
import { ResponseActionsClientError, ResponseActionsUnsupportedCapabilityError } from './errors';

describe('response actions client errors', () => {
  describe('ResponseActionsUnsupportedCapabilityError', () => {
    it('should be a 400 that carries the route error code', () => {
      const error = new ResponseActionsUnsupportedCapabilityError('Unsupported');

      expect(error).toBeInstanceOf(ResponseActionsClientError);
      expect(error.statusCode).toBe(400);
      expect(error.attributes).toEqual({
        code: ENDPOINT_ROUTE_ERROR_CODES.UNSUPPORTED_AGENT_CAPABILITY,
      });
    });

    it('should keep the code when serialized for logs', () => {
      const error = new ResponseActionsUnsupportedCapabilityError('Unsupported');

      expect(error.toJSON()).toMatchObject({
        message: 'Unsupported',
        statusCode: 400,
        attributes: { code: 'UNSUPPORTED_AGENT_CAPABILITY' },
      });
      expect(error.toString()).toContain('UNSUPPORTED_AGENT_CAPABILITY');
    });

    it('should not add attributes to a plain client error', () => {
      expect(new ResponseActionsClientError('x', 400).toJSON()).not.toHaveProperty('attributes');
    });
  });
});

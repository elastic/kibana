/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  agentsNotEligibleMessage,
  RouteErrorCode,
} from '../../../common/workflows/contract/route_messages';
import { apiError } from '../test_helpers';
import { toDispatchRejection } from './errors';

describe('workflow errors', () => {
  describe('toDispatchRejection', () => {
    it('preserves the ineligible agent names in a validation error', () => {
      const message = agentsNotEligibleMessage(['agent-1']);
      expect(
        toDispatchRejection(apiError(400, message, RouteErrorCode.AGENTS_NOT_ELIGIBLE))
      ).toMatchObject({
        type: 'ValidationError',
        details: { code: 'AGENTS_NOT_ELIGIBLE' },
        message,
      });
    });
  });
});

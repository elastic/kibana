/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { lazySchema, z } from '@kbn/zod/v4';
import { RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE } from '../../../../../endpoint/service/response_actions/constants';
import {
  isResponseActionStepSharedResultKey,
  responseActionStepEndpointResultSchema,
  responseActionStepOutputSchema,
} from '../schemas';

export const RESPONSE_ACTION_STEPS_PRODUCT_FEATURE =
  ProductFeatureSecurityKey.endpointResponseActions;

/**
 * Callers return before registering anything when `responseActionsWorkflowStepsEnabled` is off.
 * This decides the product feature half: `undefined` (never set or unreadable) fails closed.
 */
export const isResponseActionStepRegistrationAllowed = ({
  productFeatureEnabled,
}: {
  productFeatureEnabled: boolean | undefined;
}): boolean => productFeatureEnabled === true;

/**
 * Adds step-specific per-host result fields to the shared output schema. Every extra field is made optional,
 * because fallback outputs (for example `DISPATCH_UNCONFIRMED`) never carry them, and none may redefine a
 * shared result key.
 */
export const buildResponseActionStepOutputSchema = <TShape extends z.ZodRawShape>(
  resultShape: TShape
) => {
  const redefinedKeys = Object.keys(resultShape).filter(isResponseActionStepSharedResultKey);
  if (redefinedKeys.length > 0) {
    throw new Error(
      `Response action step result fields cannot redefine shared keys: ${redefinedKeys.join(', ')}`
    );
  }
  return lazySchema(() =>
    responseActionStepOutputSchema.extend({
      results: z
        .array(responseActionStepEndpointResultSchema.extend(z.object(resultShape).partial().shape))
        .max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE),
    })
  );
};

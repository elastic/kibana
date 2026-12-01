/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { ProductFeatureSecurityKey } from '@kbn/security-solution-features/keys';
import { lazySchema, z } from '@kbn/zod/v4';
import { RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE } from '../../../../api/endpoint/actions/common/base';
import { responseActionStepEndpointResultSchema, responseActionStepOutputSchema } from '../schemas';

export const RESPONSE_ACTION_STEPS_PRODUCT_FEATURE =
  ProductFeatureSecurityKey.endpointResponseActions;

export const isResponseActionStepRegistrationAllowed = ({
  flagEnabled,
  productFeatureEnabled,
}: {
  flagEnabled: boolean;
  productFeatureEnabled: boolean | undefined;
}): boolean => flagEnabled && productFeatureEnabled === true;

/** Extra result fields must be optional so fallback outputs remain valid. */
export const buildResponseActionStepOutputSchema = <TShape extends z.ZodRawShape>(
  resultShape: TShape
) =>
  lazySchema(() =>
    responseActionStepOutputSchema.extend({
      results: z
        .array(responseActionStepEndpointResultSchema.extend(resultShape))
        .max(RESPONSE_ACTION_ENDPOINT_IDS_MAX_SIZE),
    })
  );

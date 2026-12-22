/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z, lazySchema } from '@kbn/zod/v4';

export enum RuleCustomizationStatus {
  CUSTOMIZED = 'CUSTOMIZED',
  NOT_CUSTOMIZED = 'NOT_CUSTOMIZED',
}

export type PrebuiltRulesFilter = z.infer<typeof PrebuiltRulesFilter>;
export const PrebuiltRulesFilter = lazySchema(() =>
  z.object({
    /**
     * Installed rule enabled state to filter by
     */
    enabled: z.boolean().optional(),
    /**
     * Tags to filter by
     */
    tags: z.array(z.string()).optional(),
    /**
     * Rule name to filter by
     */
    name: z.string().optional(),
    /**
     * Rule customization status to filter by
     */
    customization_status: z.nativeEnum(RuleCustomizationStatus).optional(),
  })
);

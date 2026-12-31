/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { CoreStart } from '@kbn/core/public';
import { getAuthenticatedPrincipal } from '@kbn/core-security-common';

export type WorkflowTemplateCreator = 'owner' | 'profileless' | 'unavailable';

/** Only use a profile tied to the authenticated principal, never a separate session lookup. */
export const getWorkflowTemplateCreator = async (
  security: CoreStart['security']
): Promise<WorkflowTemplateCreator> => {
  try {
    const user = await security.authc.getCurrentUser();
    const principal = getAuthenticatedPrincipal(user);
    if (principal.type === 'anonymous' || principal.type === 'service_account') {
      return 'profileless';
    }
    if (
      principal.type === 'user' &&
      principal.userProfileId?.trim() &&
      user.enabled &&
      user.username &&
      user.authentication_provider?.type &&
      user.authentication_realm?.name
    ) {
      return 'owner';
    }
  } catch {
    // A failed lookup is not evidence of a profile-less creator.
  }
  return 'unavailable';
};

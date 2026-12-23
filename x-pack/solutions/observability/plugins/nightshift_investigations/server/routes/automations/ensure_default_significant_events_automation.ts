/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { lazySchema, z } from '@kbn/zod/v4';
import { DEFAULT_SPACE_ID } from '@kbn/core-spaces-common';
import { createNightshiftInvestigationsServerRoute } from '../create_server_route';
import type { NightshiftAutomationAttributes } from '../../lib/automations/types';
import {
  getDefaultSignificantEventsAutomationBody,
  investigatesHighSeveritySignificantEvents,
} from '../../../common/default_automations';
import { AUTOMATION_LIST_FIND_OPTIONS } from './list_automations';
import { createAutomationRoute } from './create_automation';

const { handler: createAutomation, params: createAutomationParams } =
  createAutomationRoute['POST /internal/nightshift/automations'];

export interface EnsureDefaultAutomationResponse {
  /** `false` when the space already had an automation that does the same, so nothing was added. */
  created: boolean;
  automationId: string;
}

export const ensureDefaultSignificantEventsAutomationRoute =
  createNightshiftInvestigationsServerRoute({
    endpoint: 'POST /internal/nightshift/automations/_ensure_default_significant_events',
    options: {
      access: 'internal',
      summary: 'Ensure the default significant events automation',
      description:
        'Creates the automation that investigates new significant events of high and critical severity, unless the space already has an automation that does. Idempotent.',
    },
    security: {
      authz: { requiredPrivileges: ['manage_nightshift'] },
    },
    params: lazySchema(() => z.object({})),
    handler: async (resources): Promise<EnsureDefaultAutomationResponse> => {
      const { request, getAutomationsSoClient, context } = resources;
      const spaceId =
        (await context.core).savedObjects.client.getCurrentNamespace() ?? DEFAULT_SPACE_ID;
      const existing = (
        await getAutomationsSoClient(request, spaceId).find<NightshiftAutomationAttributes>(
          AUTOMATION_LIST_FIND_OPTIONS
        )
      ).saved_objects.find(({ attributes }) =>
        investigatesHighSeveritySignificantEvents(attributes)
      );
      if (existing) {
        return { created: false, automationId: existing.id };
      }

      const created = await createAutomation({
        ...resources,
        params: createAutomationParams.parse({ body: getDefaultSignificantEventsAutomationBody() }),
      } as never);
      return { created: true, automationId: created.id };
    },
  });

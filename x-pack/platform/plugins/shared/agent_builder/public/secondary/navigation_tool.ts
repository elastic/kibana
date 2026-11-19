/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { z } from '@kbn/zod/v4';
import type { BrowserApiToolDefinition } from '@kbn/agent-builder-browser/tools/browser_api_tool';

interface NavigateParams {
  appId: string;
  path?: string;
}

/** Lets the agent drive the primary app. */
export const createNavigationTool = ({
  apps,
  navigate,
}: {
  apps: Array<{ id: string; title: string }>;
  navigate: (params: NavigateParams) => Promise<void>;
}): BrowserApiToolDefinition<NavigateParams> => ({
  id: 'navigate_primary_app',
  description: [
    'Open a Kibana app next to the conversation, optionally at a path inside the app.',
    'Use it when the user asks to open, show, or go to a part of Kibana.',
    `Available apps: ${apps.map(({ id, title }) => `${id} (${title})`).join(', ')}.`,
  ].join(' '),
  schema: z.object({
    appId: z.string().describe('The id of the app to open, from the list of available apps.'),
    path: z
      .string()
      .optional()
      .describe('Optional path inside the app, for example "#/view/<dashboardId>".'),
  }),
  handler: navigate,
});

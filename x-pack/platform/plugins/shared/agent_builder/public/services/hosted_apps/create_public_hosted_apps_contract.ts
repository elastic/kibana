/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { HostedAppsServiceStartContract } from '@kbn/agent-builder-browser';
import type { HostedAppsService } from './hosted_apps_service';

export const createPublicHostedAppsContract = ({
  hostedAppsService,
}: {
  hostedAppsService: HostedAppsService;
}): HostedAppsServiceStartContract => ({
  register: (registration) => hostedAppsService.register(registration),
});

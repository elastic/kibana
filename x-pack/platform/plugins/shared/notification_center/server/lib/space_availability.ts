/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { PluginStart } from '@kbn/core-di';
import { Request } from '@kbn/core-di-server';
import type { KibanaRequest } from '@kbn/core/server';
import type { SpacesPluginStart } from '@kbn/spaces-plugin/server';
import { NOTIFICATION_CENTER_FEATURE_ID } from '../../common/features';

/**
 * Whether the Notification Center feature is switched off in the request's space.
 *
 * Disabling a feature in a space does not revoke the Elasticsearch application privileges of
 * roles that grant it, so the route privilege check alone still lets those users through.
 */
@injectable()
export class SpaceAvailabilityService {
  constructor(
    @inject(PluginStart<SpacesPluginStart>('spaces')) private readonly spaces: SpacesPluginStart,
    @inject(Request) private readonly request: KibanaRequest
  ) {}

  public async isDisabled(): Promise<boolean> {
    const space = await this.spaces.spacesService.getActiveSpace(this.request);
    return space.disabledFeatures.includes(NOTIFICATION_CENTER_FEATURE_ID);
  }
}

export const DISABLED_IN_SPACE_MESSAGE = 'Notification Center is disabled in this space.';

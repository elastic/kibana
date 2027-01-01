/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { Response } from '@kbn/core-di-server';
import type { KibanaResponseFactory } from '@kbn/core/server';
import { MARK_ALL_READ_PATH } from '../../common/routes';
import { NOTIFICATION_MARK_AUTHZ } from '../constants';
import { ReadStateService } from '../lib/read_state';
import { DISABLED_IN_SPACE_MESSAGE, SpaceAvailabilityService } from '../lib/space_availability';

/**
 * `POST /internal/notification_center/notifications/_mark_all_read`
 * Advances the user's `readAllBefore` marker to now and clears their per-id read overrides.
 * Anonymous users (no `profile_uid`) have no read-state, so the call is forbidden.
 */
@injectable()
export class MarkAllReadRoute {
  static method = 'post' as const;
  static path = MARK_ALL_READ_PATH;
  static options = { access: 'internal' } as const;
  static security = NOTIFICATION_MARK_AUTHZ;
  static validate = false as const;

  constructor(
    @inject(ReadStateService) private readonly readState: ReadStateService,
    @inject(SpaceAvailabilityService) private readonly availability: SpaceAvailabilityService,
    @inject(Response) private readonly response: KibanaResponseFactory
  ) {}

  async handle() {
    if (await this.availability.isDisabled()) {
      return this.response.forbidden({ body: { message: DISABLED_IN_SPACE_MESSAGE } });
    }

    if (!this.readState.hasUserProfile) {
      return this.response.forbidden({
        body: { message: 'A user profile is required to modify read state.' },
      });
    }

    const readAllBefore = await this.readState.markAllRead();
    return this.response.ok({ body: { success: true, read_all_before: readAllBefore } });
  }
}

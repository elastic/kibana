/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { Request, Response } from '@kbn/core-di-server';
import type { KibanaRequest, KibanaResponseFactory } from '@kbn/core/server';
import { MARK_SEEN_PATH } from '../../common/routes';
import { NOTIFICATION_MARK_AUTHZ } from '../constants';
import { ReadStateService } from '../lib/read_state';
import { DISABLED_IN_SPACE_MESSAGE, SpaceAvailabilityService } from '../lib/space_availability';

/**
 * `POST /internal/notification_center/notifications/_mark_seen`
 * Stamps the seen marker of the current space to now when the user opens the bell there, so that
 * space's unread dot only counts what arrives afterwards. Other spaces keep their own markers.
 * Items stay unread in the list. Callers without a user profile are forbidden.
 */
@injectable()
export class MarkSeenRoute {
  static method = 'post' as const;
  static path = MARK_SEEN_PATH;
  static options = { access: 'internal' } as const;
  static security = NOTIFICATION_MARK_AUTHZ;
  static validate = false as const;

  constructor(
    @inject(ReadStateService) private readonly readState: ReadStateService,
    @inject(SpaceAvailabilityService) private readonly availability: SpaceAvailabilityService,
    @inject(Request) private readonly request: KibanaRequest,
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

    const seenBefore = await this.readState.markSeen(this.request.spaceId);
    return this.response.ok({ body: { success: true, seen_before: seenBefore } });
  }
}

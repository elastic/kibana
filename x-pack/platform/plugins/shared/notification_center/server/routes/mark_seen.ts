/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { inject, injectable } from 'inversify';
import { Response } from '@kbn/core-di-server';
import type { KibanaResponseFactory } from '@kbn/core/server';
import { MARK_SEEN_PATH } from '../../common/routes';
import { NOTIFICATION_MARK_AUTHZ } from '../constants';
import { ReadStateService } from '../lib/read_state';

/**
 * `POST /internal/notification_center/notifications/_mark_seen`
 * Stamps `seenBefore` to now when the user opens the bell, so the unread dot only counts what
 * arrives afterwards. Items stay unread in the list. Callers without a user profile are forbidden.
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
    @inject(Response) private readonly response: KibanaResponseFactory
  ) {}

  async handle() {
    if (!this.readState.hasUserProfile) {
      return this.response.forbidden({
        body: { message: 'A user profile is required to modify read state.' },
      });
    }

    const seenBefore = await this.readState.markSeen();
    return this.response.ok({ body: { success: true, seen_before: seenBefore } });
  }
}

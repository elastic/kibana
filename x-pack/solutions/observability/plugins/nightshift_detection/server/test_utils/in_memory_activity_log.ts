/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { ActivityRecord } from '../../common/activity';
import type { ActivityLog } from '../lib/activity/activity_log';

/** An activity log that keeps what was recorded, in order, for tests to assert on. */
export class InMemoryActivityLog implements ActivityLog {
  public readonly recorded: ActivityRecord[] = [];

  public record(entry: ActivityRecord): void {
    this.recorded.push(entry);
  }

  /** Nothing to store: the account scope flushes, and its tests use Core's client. */
  public async flush(): Promise<void> {}
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { AppliedWriteStore } from '@kbn/nightshift-shared';
import type { LearnedIn } from '../../common/learned_in';

export interface WriteProvenance {
  conversationId?: string;
  roundId?: string;
  workflowExecutionId?: string;
  /** Connector ids the round used; the wiki records them on the pages the round writes. */
  sources?: string[];
  /** The conversation as Learned in (investigation or chat); the wiki records it on each write. */
  learnedIn?: LearnedIn;
}

export interface AppliedWriteRecord {
  store: AppliedWriteStore;
  item_id: string;
  action: string;
  version?: string | number;
  before_status?: string;
  after_status?: string;
  before_content?: string;
  after_content?: string;
  replaced_ids?: string[];
}

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import type { SlackSearchMessagesInput } from './types';

export const buildSearchQuery = ({
  query,
  inChannel,
  fromUser,
  after,
  before,
}: Pick<SlackSearchMessagesInput, 'query' | 'inChannel' | 'fromUser' | 'after' | 'before'>) =>
  [
    query,
    inChannel && `in:${inChannel}`,
    fromUser && `from:${fromUser}`,
    after && `after:${after}`,
    before && `before:${before}`,
  ]
    .filter(Boolean)
    .join(' ');

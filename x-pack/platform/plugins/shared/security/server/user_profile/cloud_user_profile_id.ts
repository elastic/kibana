/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';

/**
 * Derives the Elasticsearch user profile ID for an Elastic Cloud user outside a security domain.
 */
export const getCloudUserProfileId = (username: string | number): string =>
  `u_${createHash('sha256').update(String(username)).digest('base64url')}_0`;

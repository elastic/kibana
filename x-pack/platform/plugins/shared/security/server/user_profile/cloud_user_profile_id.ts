/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { createHash } from 'crypto';

/**
 * Elastic Cloud users are not part of a security domain, so Elasticsearch creates their profile ID
 * from the username alone. Their username is the Cloud user ID, so the profile ID can be derived
 * without a profile document.
 */
export const getCloudUserProfileId = (username: string | number): string =>
  `u_${createHash('sha256').update(String(username)).digest('base64url')}_0`;

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { Sha256 } from '@kbn/crypto-browser';

/**
 * SHA-256 hex digest of the UTF-8 string `<Cloud ID>:<unit ID>`, or of the unit ID alone without a
 * Cloud ID. Server events must use the same recipe to join on `unit_id`.
 */
export const hashUnitId = (unitId: string, cloudId?: string): string =>
  new Sha256().update(cloudId ? `${cloudId}:${unitId}` : unitId, 'utf8').digest('hex');

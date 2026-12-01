/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { createSHA256Hash } from '@kbn/crypto';

/**
 * Fingerprints the exact yaml a scheduled workflow was saved with. Writers store it with the
 * schedule revision, and the scheduled runner recomputes it from the yaml it loads. A writer that
 * does not know about it, such as an older Kibana node, changes the yaml but keeps the stored
 * value, so the two stop matching and the run is skipped.
 */
export const computeScheduleFingerprint = (yaml: string): string => createSHA256Hash(yaml);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { DistributorRecording } from './recording';

/** The recordings of the package, one folder each. `record` writes here, and tests read from here. */
export const RECORDINGS_DIR = join(__dirname, '..', '..', 'recordings');

export const loadDistributorRecording = (recording: string): DistributorRecording =>
  JSON.parse(readFileSync(join(RECORDINGS_DIR, recording, 'distributor.json'), 'utf8'));

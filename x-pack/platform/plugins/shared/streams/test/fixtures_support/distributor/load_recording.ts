/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import type { DistributorRecording } from './recording';

export const RECORDINGS_DIR = join(__dirname, '..', '..', 'fixtures', 'recordings');

export const loadDistributorRecording = (recording: string): DistributorRecording =>
  JSON.parse(readFileSync(join(RECORDINGS_DIR, recording, 'distributor.json'), 'utf8'));

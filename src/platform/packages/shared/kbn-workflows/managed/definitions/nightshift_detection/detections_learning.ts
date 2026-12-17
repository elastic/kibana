/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import DETECTIONS_LEARNING_YAML from './detections_learning.yaml';
import { defineBoundWorkflow } from '../../define_bound_workflow';

export const SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW_ID =
  'system-significant-events-detections-learning';

/**
 * Learns detection rules from a completed investigation round. Installed per space and bound to
 * the detection engine service account, so the learning agent reads source data with that
 * account's role. The round-completed event is emitted by the investigation account; the run
 * still executes as this binding.
 */
export const SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW = defineBoundWorkflow({
  id: SIGNIFICANT_EVENTS_DETECTIONS_LEARNING_WORKFLOW_ID,
  pluginId: 'nightshiftDetection',
  yaml: DETECTIONS_LEARNING_YAML,
  version: 4,
});

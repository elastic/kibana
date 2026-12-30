/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW_ID } from './find_or_create_investigation';
import { ALERTZERO_HUNT_WORKFLOW_ID } from './hunt';
import { ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW_ID } from './hunt_package_report';
import { ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID } from './hunt_proposal_gate';
import { ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID } from './hunt_technology_gate';

export {
  ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW,
  ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW_ID,
} from './find_or_create_investigation';
export { ALERTZERO_HUNT_WORKFLOW, ALERTZERO_HUNT_WORKFLOW_ID } from './hunt';
export {
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW,
  ALERTZERO_WORKER_HUNT_CONTINUOUS_THREAT_HUNT_WORKFLOW_ID,
} from './hunt_continuous_threat_hunt';
export {
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW,
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW_ID,
} from './hunt_package_report';
export {
  ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW,
  ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID,
} from './hunt_proposal_gate';
export {
  ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW,
  ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID,
} from './hunt_technology_gate';
export { type HuntWorkerTemplateValues, renderHuntWorkerYaml } from './hunt_worker_template';

/**
 * Hunt's child workflows. They have no trigger, so they are installed globally for the Worker's
 * `workflow.execute` steps to resolve.
 */
export const ALERTZERO_HUNT_CHILD_WORKFLOW_IDS = [
  ALERTZERO_HUNT_WORKFLOW_ID,
  ALERTZERO_HUNT_FIND_OR_CREATE_INVESTIGATION_WORKFLOW_ID,
  ALERTZERO_HUNT_PACKAGE_REPORT_WORKFLOW_ID,
  ALERTZERO_HUNT_PROPOSAL_GATE_WORKFLOW_ID,
  ALERTZERO_HUNT_TECHNOLOGY_GATE_WORKFLOW_ID,
] as const;

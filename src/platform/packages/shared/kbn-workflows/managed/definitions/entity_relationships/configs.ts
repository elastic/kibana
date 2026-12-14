/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { ACCESSES_AWS_CLOUDTRAIL_CONFIG } from './accesses_aws_cloudtrail';
import { ACCESSES_CROWDSTRIKE_FDR_CONFIG } from './accesses_crowdstrike_fdr';
import { ACCESSES_ELASTIC_DEFEND_CONFIG } from './accesses_elastic_defend';
import { ACCESSES_SYSTEM_AUTH_CONFIG } from './accesses_system_auth';
import { ACCESSES_SYSTEM_SECURITY_CONFIG } from './accesses_system_security';
import { ADMINISTERS_ACTIVE_DIRECTORY_CONFIG } from './administers_active_directory';
import { COMMUNICATES_WITH_AWS_CLOUDTRAIL_CONFIG } from './communicates_with_aws_cloudtrail';
import { COMMUNICATES_WITH_CROWDSTRIKE_FDR_CONFIG } from './communicates_with_crowdstrike_fdr';
import { COMMUNICATES_WITH_ELASTIC_DEFEND_CONFIG } from './communicates_with_elastic_defend';
import { COMMUNICATES_WITH_JAMF_PRO_CONFIG } from './communicates_with_jamf_pro';
import { COMMUNICATES_WITH_SYSTEM_AUTH_CONFIG } from './communicates_with_system_auth';
import { COMMUNICATES_WITH_SYSTEM_SECURITY_CONFIG } from './communicates_with_system_security';
import type { RelationshipWorkflowConfig } from './generator/types';
import { OWNS_ENTRA_ID_CONFIG } from './owns_entra_id';
import { OWNS_OKTA_CONFIG } from './owns_okta';
import { SUPERVISES_ENTRA_ID_CONFIG } from './supervises_entra_id';
import { SUPERVISES_GOOGLE_WORKSPACE_CONFIG } from './supervises_google_workspace';
import { SUPERVISES_OKTA_CONFIG } from './supervises_okta';
import { SUPERVISES_SAILPOINT_CONFIG } from './supervises_sailpoint';
import { SUPERVISES_WORKDAY_CONFIG } from './supervises_workday';

/** The config of every relationship workflow. The generator writes one YAML file for each. */
export const ENTITY_RELATIONSHIP_WORKFLOW_CONFIGS: readonly RelationshipWorkflowConfig[] = [
  ACCESSES_AWS_CLOUDTRAIL_CONFIG,
  ACCESSES_CROWDSTRIKE_FDR_CONFIG,
  ACCESSES_ELASTIC_DEFEND_CONFIG,
  ACCESSES_SYSTEM_AUTH_CONFIG,
  ACCESSES_SYSTEM_SECURITY_CONFIG,
  ADMINISTERS_ACTIVE_DIRECTORY_CONFIG,
  COMMUNICATES_WITH_AWS_CLOUDTRAIL_CONFIG,
  COMMUNICATES_WITH_CROWDSTRIKE_FDR_CONFIG,
  COMMUNICATES_WITH_ELASTIC_DEFEND_CONFIG,
  COMMUNICATES_WITH_JAMF_PRO_CONFIG,
  COMMUNICATES_WITH_SYSTEM_AUTH_CONFIG,
  COMMUNICATES_WITH_SYSTEM_SECURITY_CONFIG,
  OWNS_ENTRA_ID_CONFIG,
  OWNS_OKTA_CONFIG,
  SUPERVISES_ENTRA_ID_CONFIG,
  SUPERVISES_GOOGLE_WORKSPACE_CONFIG,
  SUPERVISES_OKTA_CONFIG,
  SUPERVISES_SAILPOINT_CONFIG,
  SUPERVISES_WORKDAY_CONFIG,
];

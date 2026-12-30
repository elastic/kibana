/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { InvestigationRouteDependencies } from '../types';
import { registerAssignInvestigationRoute } from './assign_investigation';
import { registerSetInvestigationStatusRoute } from './set_investigation_status';
import { registerSetInvestigationSeverityRoute } from './set_investigation_severity';
import { registerGetInvestigationClosePreviewRoute } from './get_investigation_close_preview';
import { registerGetSeverityBucketsRoute } from './get_severity_buckets';
import { registerGetSeverityCountsRoute } from './get_severity_counts';
import { registerGetImpactedEntitiesRoute } from './get_impacted_entities';
import { registerGetInvestigationRoute } from './get_investigation';
import { registerListInvestigationsRoute } from './list_investigations';
import { registerGetInvestigationsPrivilegesRoute } from './get_investigations_privileges';

export const registerInvestigationRoutes = (deps: InvestigationRouteDependencies) => {
  registerAssignInvestigationRoute(deps);
  registerSetInvestigationStatusRoute(deps);
  registerSetInvestigationSeverityRoute(deps);
  registerGetInvestigationClosePreviewRoute(deps);
  // Before `{id}`, so `_severity_counts`, `_severity_buckets`, and `_impacted_entities` are never read as investigation ids.
  registerGetSeverityCountsRoute(deps);
  registerGetSeverityBucketsRoute(deps);
  registerGetImpactedEntitiesRoute(deps);
  registerListInvestigationsRoute(deps);
  registerGetInvestigationRoute(deps);
  registerGetInvestigationsPrivilegesRoute(deps);
};

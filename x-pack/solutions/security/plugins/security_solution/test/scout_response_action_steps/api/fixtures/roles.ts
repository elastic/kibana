/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { KibanaRole } from '@kbn/scout-security';
import { getNoResponseActionsRole } from '../../../../scripts/endpoint/common/roles_users/without_response_actions_role';

/** Grants the requested Security sub-features and workflow management in one space. */
export const responseActionStepRole = ({
  spaceId,
  siemSubFeatures,
}: {
  spaceId: string;
  siemSubFeatures: readonly string[];
}): KibanaRole => {
  const base = getNoResponseActionsRole();

  return {
    elasticsearch: {
      cluster: [...(base.elasticsearch.cluster ?? [])],
      indices: (base.elasticsearch.indices ?? []).map((index) => ({
        names: [...index.names],
        privileges: [...index.privileges],
      })),
    },
    kibana: [
      {
        base: [],
        feature: {
          ...base.kibana[0].feature,
          siemV5: [...(base.kibana[0].feature.siemV5 ?? []), ...siemSubFeatures],
          workflowsManagement: ['all'],
        },
        spaces: [spaceId],
      },
    ],
  };
};

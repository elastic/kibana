/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { estypes } from '@elastic/elasticsearch';

import type { AlertAssignees } from '@kbn/security-solution-detection-common';
import { DETECTION_ENGINE_ALERT_ASSIGNEES_URL } from '../../../../common/constants';
import { KibanaServices } from '../../lib/kibana';

export const setAlertAssignees = async ({
  assignees,
  ids,
  signal,
}: {
  assignees: AlertAssignees;
  ids: string[];
  signal: AbortSignal | undefined;
}): Promise<estypes.UpdateByQueryResponse> => {
  return KibanaServices.get().http.fetch<estypes.UpdateByQueryResponse>(
    DETECTION_ENGINE_ALERT_ASSIGNEES_URL,
    {
      method: 'POST',
      version: '2023-10-31',
      body: JSON.stringify({ assignees, ids }),
      signal,
    }
  );
};

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback, useState } from 'react';

import type { endpoint_service_response_actions_constants_ResponseActionAgentType as ResponseActionAgentType } from '@kbn/security-solution-endpoint-common';
import { useAppToasts } from '../../../../hooks/use_app_toasts';
import { HOST_ISOLATION_FAILURE } from '../../../../../detections/containers/detection_engine/alerts/translations';
import { createHostIsolation } from '../../../../../detections/containers/detection_engine/alerts/api';

interface HostIsolationStatus {
  loading: boolean;
  /** Boolean return will indicate if isolation action was created successful */
  isolateHost: () => Promise<boolean>;
}

interface UseHostIsolationProps {
  endpointId: string;
  comment: string;
  caseIds?: string[];
  agentType: ResponseActionAgentType;
}

export const useHostIsolation = ({
  endpointId,
  comment,
  caseIds,
  agentType,
}: UseHostIsolationProps): HostIsolationStatus => {
  const [loading, setLoading] = useState(false);
  const { addError } = useAppToasts();

  const isolateHost = useCallback(async () => {
    try {
      setLoading(true);
      const isolationStatus = await createHostIsolation({
        endpointId,
        comment,
        caseIds: caseIds && caseIds.length > 0 ? caseIds : undefined,
        agentType,
      });
      setLoading(false);
      return isolationStatus.action ? true : false;
    } catch (error) {
      setLoading(false);
      addError(error, { title: HOST_ISOLATION_FAILURE });
      return false;
    }
  }, [endpointId, comment, caseIds, agentType, addError]);
  return { loading, isolateHost };
};

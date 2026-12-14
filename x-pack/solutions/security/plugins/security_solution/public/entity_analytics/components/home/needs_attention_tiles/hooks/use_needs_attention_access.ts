/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import { APP_ID } from '../../../../../../common/constants';
import { useKibana } from '../../../../../common/lib/kibana';
import { useUserPrivileges } from '../../../../../common/components/user_privileges';
import { useAlertsPrivileges } from '../../../../../detections/containers/detection_engine/alerts/use_alerts_privileges';
import { useAnomalyPrivileges } from '../../../../api/hooks/use_anomaly_privileges';
import { useMissingRiskEnginePrivileges } from '../../../../hooks/use_missing_risk_engine_privileges';
import type { ReadAccess } from '../../entities_grid';

const ML_GET_JOBS_PRIVILEGE = 'ui:ml/canGetJobs';

export const useNeedsAttentionAccess = () => {
  const riskEngineReadPrivileges = useMissingRiskEnginePrivileges({ readonly: true });
  const anomalyPrivilegesQuery = useAnomalyPrivileges();
  const {
    detectionEnginePrivileges: { error: alertsPrivilegesError, result: alertsPrivilegesResult },
  } = useUserPrivileges();
  // `hasAlertsRead` needs both the Security > Alerts feature privilege and read on the alerts
  // index; `hasIndexRead` is null until the index privileges are known.
  const {
    hasIndexRead: hasAlertsIndexRead,
    hasAlertsRead,
    loading: isAlertsPrivilegesLoading,
  } = useAlertsPrivileges();
  const { cases } = useKibana().services;

  // Index read without `hasAlertsRead` can only mean the Alerts feature privilege is missing. When
  // the index privilege is missing too, the callout already lists the index.
  const alertsFeatureMissing = hasAlertsIndexRead === true && hasAlertsRead === false;

  const alerts = getReadAccess({
    isLoading: isAlertsPrivilegesLoading,
    isError: alertsPrivilegesError != null,
    canRead: hasAlertsIndexRead == null ? undefined : hasAlertsRead,
  });
  const risk = getReadAccess({
    isLoading: riskEngineReadPrivileges.isLoading,
    isError: riskEngineReadPrivileges.isError ?? false,
    canRead:
      !riskEngineReadPrivileges.isLoading && riskEngineReadPrivileges.hasAllRequiredPrivileges,
  });
  const anomalies = getReadAccess({
    isLoading: anomalyPrivilegesQuery.isLoading,
    isError: anomalyPrivilegesQuery.isError,
    canRead:
      anomalyPrivilegesQuery.data?.has_read_permissions === true &&
      anomalyPrivilegesQuery.data.privileges.kibana?.[ML_GET_JOBS_PRIVILEGE] !== false,
  });
  // Users who can't read Security cases get no case counts: no Cases column, not zeros.
  const canReadCases = cases.helpers.canUseCases([APP_ID]).read;
  const readAccess = useMemo(
    (): ReadAccess => ({ alerts, risk, anomalies, cases: canReadCases }),
    [alerts, risk, anomalies, canReadCases]
  );

  return {
    readAccess,
    riskEngineReadPrivileges,
    anomalyPrivilegesQuery,
    alertsIndexPrivileges: alertsPrivilegesResult?.index,
    alertsFeatureMissing,
  };
};

/**
 * `undefined` while the check loads, so nothing runs before the answer is known. A check that
 * fails counts as access, so a privileges error never hides data the user may be able to read.
 */
const getReadAccess = ({
  isLoading,
  isError,
  canRead,
}: {
  isLoading: boolean;
  isError: boolean;
  canRead: boolean | undefined;
}): boolean | undefined => {
  if (isError) return true;
  return isLoading ? undefined : canRead;
};

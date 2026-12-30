/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo } from 'react';
import { useLocation, useRouteMatch } from 'react-router-dom';

import { parseReturnTarget } from '../../../../../services/package_policy_return_target';

import { EditPackagePolicyForm } from '../edit_package_policy_page';

export const UpgradePackagePolicyPage = memo(() => {
  const {
    params: { packagePolicyId, policyId },
  } = useRouteMatch<{ policyId: string; packagePolicyId: string }>();
  const { search } = useLocation();

  const returnTarget = parseReturnTarget(search, 'agent-policy');

  return (
    <EditPackagePolicyForm
      packagePolicyId={packagePolicyId}
      policyId={policyId}
      returnTarget={returnTarget}
      forceUpgrade
    />
  );
});

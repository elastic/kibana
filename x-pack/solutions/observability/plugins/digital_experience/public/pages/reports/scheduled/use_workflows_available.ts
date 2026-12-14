/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useEffect, useState } from 'react';
import { useKibanaServices } from '../../../hooks/use_kibana_services';

/**
 * Client-side check for whether Workflows is installed and licensed, without issuing a network
 * request on page load. Server routes remain authoritative for serverless/feature-flag checks.
 */
export const useWorkflowsAvailable = (enabled = true): boolean => {
  const { licensing, workflowsManagement } = useKibanaServices();
  const [isLicensed, setIsLicensed] = useState(false);

  useEffect(() => {
    if (!enabled || !workflowsManagement || !licensing) {
      setIsLicensed(false);
      return;
    }
    const subscription = licensing.license$.subscribe((license) => {
      setIsLicensed(
        Boolean(license.isAvailable && license.isActive && license.hasAtLeast('enterprise'))
      );
    });
    return () => subscription.unsubscribe();
  }, [enabled, workflowsManagement, licensing]);

  return enabled && Boolean(workflowsManagement) && isLicensed;
};

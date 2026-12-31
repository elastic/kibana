/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { AppHeaderMenu } from '@kbn/app-header';
import { i18n } from '@kbn/i18n';
import type { QueryLogsDeployment } from '../deployment';

export const useCloudMenu = (
  deployment: QueryLogsDeployment,
  cloudDeploymentUrl?: string
): AppHeaderMenu | undefined =>
  useMemo<AppHeaderMenu | undefined>(
    () =>
      deployment === 'ech' && cloudDeploymentUrl
        ? {
            items: [
              {
                id: 'manageInCloud',
                label: i18n.translate('xpack.queryLogs.waiting.manageInCloudLink', {
                  defaultMessage: 'Manage in Cloud',
                }),
                iconType: 'external',
                href: cloudDeploymentUrl,
                target: '_blank',
                testId: 'queryLogsManageInCloudLink',
              },
            ],
          }
        : undefined,
    [deployment, cloudDeploymentUrl]
  );

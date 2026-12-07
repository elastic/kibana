/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { apm } from '@elastic/apm-rum';
import { useEffect, useMemo, useState } from 'react';

import type { CloudStart } from '@kbn/cloud-plugin/public';
import type {
  ContextSwitcherEnvironmentConfig,
  LinksListItem,
} from '@kbn/context-switcher-components';
import type { CoreStart } from '@kbn/core/public';
import { i18n } from '@kbn/i18n';
import { useQuery } from '@kbn/react-query';

const FALLBACK_ENVIRONMENT_NAME: Record<'project' | 'deployment', string> = {
  project: i18n.translate('xpack.spaces.contextSwitcher.environment.projectFallback', {
    defaultMessage: 'Project',
  }),
  deployment: i18n.translate('xpack.spaces.contextSwitcher.environment.deploymentFallback', {
    defaultMessage: 'Deployment',
  }),
};

export const useEnvironmentContext = ({
  cloud,
  http,
  isServerless,
}: {
  cloud?: CloudStart;
  http: CoreStart['http'];
  isServerless?: boolean;
}): ContextSwitcherEnvironmentConfig | undefined => {
  const isCloud = cloud?.isCloudEnabled ?? false;

  const [environmentName, setEnvironmentName] = useState<string>(() =>
    isServerless ? (cloud?.serverless.projectName ?? '') : ''
  );

  const { data: cloudDeploymentResourceName } = useQuery({
    queryKey: ['cloudDeploymentResourceName'],
    queryFn: async () => {
      try {
        const response = await http.get<{ resourceData?: { deployment?: { name?: string } } }>(
          '/internal/cloud/solution',
          {
            version: '1',
          }
        );

        return response?.resourceData?.deployment?.name ?? '';
      } catch (error) {
        apm.captureError(error, {
          labels: {
            errorContext: 'projectContextSwitcher',
          },
        });
      }
    },
    enabled: isCloud && !isServerless,
    refetchOnWindowFocus: false,
  });

  useEffect(() => {
    if (!isCloud || isServerless) return;

    if (cloudDeploymentResourceName) {
      setEnvironmentName(cloudDeploymentResourceName);
    }

    return;
  }, [isCloud, isServerless, cloudDeploymentResourceName]);

  return useMemo((): ContextSwitcherEnvironmentConfig | undefined => {
    if (!cloud || (!isCloud && !isServerless)) return undefined;

    const environmentType = isServerless ? 'project' : 'deployment';
    const isProject = environmentType === 'project';
    const name = environmentName || FALLBACK_ENVIRONMENT_NAME[environmentType];
    const submenuItems: LinksListItem[] = [];
    const submenuFooterAction: Array<LinksListItem | null> = [];

    if (cloud.deploymentUrl) {
      submenuItems.push({
        id: 'manage',
        label: isProject
          ? i18n.translate('xpack.spaces.contextSwitcher.manageProject', {
              defaultMessage: 'Manage this project',
            })
          : i18n.translate('xpack.spaces.contextSwitcher.manageDeployment', {
              defaultMessage: 'Manage this deployment',
            }),
        href: cloud.deploymentUrl,
        iconType: 'gear',
      });
    }

    const allEnvironmentResourcesUrl = isProject ? cloud.projectsUrl : cloud.deploymentsUrl;
    const createEnvironmentResourceUrl = isProject
      ? cloud.createProjectUrl
      : cloud.createDeploymentUrl;
    const createEnvironmentResourceLabel = isProject
      ? i18n.translate('xpack.spaces.contextSwitcher.createProjectLabel', {
          defaultMessage: 'Create project',
        })
      : i18n.translate('xpack.spaces.contextSwitcher.createDeploymentLabel', {
          defaultMessage: 'Create deployment',
        });

    submenuFooterAction.push(
      allEnvironmentResourcesUrl
        ? {
            id: 'viewAll',
            label: isProject
              ? i18n.translate('xpack.spaces.contextSwitcher.viewAllProjects', {
                  defaultMessage: 'View all projects',
                })
              : i18n.translate('xpack.spaces.contextSwitcher.viewAllDeployments', {
                  defaultMessage: 'View all deployments',
                }),
            href: allEnvironmentResourcesUrl,
            iconType: 'grid',
          }
        : null
    );

    submenuFooterAction.push(
      createEnvironmentResourceUrl
        ? {
            id: isProject ? 'createProject' : 'createDeployment',
            label: createEnvironmentResourceLabel,
            href: createEnvironmentResourceUrl,
            iconType: 'plus',
          }
        : null
    );

    return {
      environmentType,
      name,
      submenuItems,
      submenuFooterAction: submenuFooterAction.filter(Boolean) as LinksListItem[],
    };
  }, [cloud, environmentName, isCloud, isServerless]);
};

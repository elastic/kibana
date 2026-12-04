/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { PackageListItem } from '@kbn/fleet-plugin/common';
import { useGetPackagesQuery } from '@kbn/fleet-plugin/public';
import { useKibana } from '../../../../common/lib/kibana';
import { SOURCE_PACKAGE_NAMES } from '../components/source_badge_config';
import { AI_SECURITY_SOURCES } from '../queries/source_queries';

/** The Fleet packages behind the sources the page names, by package name. */
export const useSourcePackages = (): ReadonlyMap<string, PackageListItem> => {
  const { data } = useGetPackagesQuery({ prerelease: true });
  return useMemo(
    () =>
      new Map(
        (data?.items ?? [])
          .filter((item) => SOURCE_PACKAGE_NAMES.includes(item.name))
          .map((item) => [item.name, item] as const)
      ),
    [data]
  );
};

/** The overview of a package found in the Fleet catalogue, in the current space. */
export const useSourceIntegrationUrl = (): ((source: string) => string | undefined) => {
  const { application } = useKibana().services;
  const packages = useSourcePackages();
  return (source) => {
    const packageName = AI_SECURITY_SOURCES.find((name) => name === source);
    const integration = packageName && packages.get(packageName);
    return integration
      ? application.getUrlForApp('integrations', { path: `/detail/${integration.name}/overview` })
      : undefined;
  };
};

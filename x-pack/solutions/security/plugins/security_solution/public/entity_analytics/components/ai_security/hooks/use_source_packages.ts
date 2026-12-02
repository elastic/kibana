/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { PackageListItem } from '@kbn/fleet-plugin/common';
import { useGetPackagesQuery } from '@kbn/fleet-plugin/public';
import { SOURCE_PACKAGE_NAMES } from '../components/source_badge_config';

/** The Fleet packages behind the sources the page names, by package name, for their icons. */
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

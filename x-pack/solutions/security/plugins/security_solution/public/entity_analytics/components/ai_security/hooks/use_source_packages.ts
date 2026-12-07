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

/**
 * The Fleet package of each source that has one, where the package isn't named as the source is. A source with no
 * package in the catalogue has no entry: Codex has none, and the ChatGPT Enterprise package's `codex_log` stream is Codex in
 * the cloud, which our local session fixture is not.
 */
export const SOURCE_PACKAGES: Readonly<Record<string, string>> = {
  endpoint: 'endpoint',
  claude_code: 'claude_code',
  cursor: 'cursor',
  chatgpt_enterprise: 'openai_chatgpt_enterprise',
};

const PACKAGE_NAMES = new Set(Object.values(SOURCE_PACKAGES));

/** The Fleet packages behind the sources the page names, by package name. */
export const useSourcePackages = (): ReadonlyMap<string, PackageListItem> => {
  const { data } = useGetPackagesQuery({ prerelease: true });
  return useMemo(
    () =>
      new Map(
        (data?.items ?? [])
          .filter((item) => PACKAGE_NAMES.has(item.name))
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
    const packageName = SOURCE_PACKAGES[source];
    const integration = packageName && packages.get(packageName);
    return integration
      ? application.getUrlForApp('integrations', { path: `/detail/${integration.name}/overview` })
      : undefined;
  };
};

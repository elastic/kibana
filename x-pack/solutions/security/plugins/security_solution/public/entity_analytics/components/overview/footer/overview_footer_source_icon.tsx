/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { startCase } from 'lodash';
import { EuiAvatar, EuiSkeletonRectangle, EuiToolTip } from '@elastic/eui';
import { PackageIcon, useGetPackageInfoByKeyQuery } from '@kbn/fleet-plugin/public';

export const OverviewFooterSourceIcon: React.FC<{ source: string }> = ({ source }) => {
  const name = startCase(source);
  const { data, isLoading } = useGetPackageInfoByKeyQuery(source);

  if (isLoading) {
    return <EuiSkeletonRectangle width={16} height={16} />;
  }

  // A source that is not a package, or one the user cannot look up in Fleet, shows its initials once the lookup fails
  if (!data) {
    return (
      <EuiToolTip content={name}>
        <EuiAvatar name={name} size="s" type="space" color="plain" tabIndex={0} />
      </EuiToolTip>
    );
  }

  const { name: packageName, version, icons } = data.item;
  return (
    <EuiToolTip content={name}>
      <PackageIcon
        packageName={packageName}
        version={version}
        icons={icons}
        size="m"
        tabIndex={0}
        aria-label={name}
      />
    </EuiToolTip>
  );
};

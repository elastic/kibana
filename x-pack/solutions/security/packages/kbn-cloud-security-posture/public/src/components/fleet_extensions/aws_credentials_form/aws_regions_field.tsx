/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { NewPackagePolicyInput, PackageInfo } from '@kbn/fleet-plugin/common';
import type { NewPackagePolicy } from '@kbn/fleet-plugin/public';
import { LazyPackagePolicyInputVarField } from '@kbn/fleet-plugin/public';
import { findVariableDef, updatePolicyWithInputs } from '../utils';
import { AWS_REGIONS_FIELD_TEST_SUBJ, AWS_REGIONS_VAR_NAME } from '../constants';
import type { UpdatePolicy } from '../types';
import { useCloudSetup } from '../hooks/use_cloud_setup_context';

interface AwsRegionsFieldProps {
  input: NewPackagePolicyInput;
  newPolicy: NewPackagePolicy;
  updatePolicy: UpdatePolicy;
  packageInfo: PackageInfo;
}

const getAwsRegions = (input: NewPackagePolicyInput): string[] =>
  input.streams[0]?.vars?.[AWS_REGIONS_VAR_NAME]?.value ?? [];

/** Lets the user choose the AWS regions to scan, when the installed package declares aws.regions. */
export const AwsRegionsField = ({
  input,
  newPolicy,
  updatePolicy,
  packageInfo,
}: AwsRegionsFieldProps): JSX.Element | null => {
  const { awsPolicyType } = useCloudSetup();
  const regionsVarDef = findVariableDef(packageInfo, AWS_REGIONS_VAR_NAME);

  if (!regionsVarDef) {
    return null;
  }

  return (
    <div data-test-subj={AWS_REGIONS_FIELD_TEST_SUBJ}>
      <Suspense fallback={<EuiLoadingSpinner size="l" />}>
        <LazyPackagePolicyInputVarField
          varDef={regionsVarDef}
          value={getAwsRegions(input)}
          onChange={(regions: string[]) => {
            updatePolicy({
              updatedPolicy: updatePolicyWithInputs(newPolicy, awsPolicyType, {
                [AWS_REGIONS_VAR_NAME]: { value: regions, type: 'text' },
              }),
            });
          }}
        />
      </Suspense>
    </div>
  );
};

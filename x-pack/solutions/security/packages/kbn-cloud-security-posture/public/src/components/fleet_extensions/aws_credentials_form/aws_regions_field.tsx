/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense } from 'react';
import { EuiLoadingSpinner } from '@elastic/eui';
import type { NewPackagePolicyInput, RegistryVarsEntry } from '@kbn/fleet-plugin/common';
import type { PackagePolicyValidationResults } from '@kbn/fleet-plugin/common/services';
import type { NewPackagePolicy } from '@kbn/fleet-plugin/public';
import { LazyPackagePolicyInputVarField } from '@kbn/fleet-plugin/public';
import { updatePolicyWithInputs } from '../utils';
import { AWS_REGIONS_FIELD_TEST_SUBJ, AWS_REGIONS_VAR_NAME } from '../constants';
import type { UpdatePolicy } from '../types';
import { useCloudSetup } from '../hooks/use_cloud_setup_context';

interface AwsRegionsFieldProps {
  input: NewPackagePolicyInput;
  newPolicy: NewPackagePolicy;
  updatePolicy: UpdatePolicy;
  /** The installed package's aws.regions variable, or undefined when the package does not declare it. */
  regionsVarDef?: RegistryVarsEntry;
  validationResults?: PackagePolicyValidationResults;
}

const getAwsRegions = (input: NewPackagePolicyInput): string[] =>
  input.streams[0]?.vars?.[AWS_REGIONS_VAR_NAME]?.value ?? [];

const getAwsRegionsErrors = (
  input: NewPackagePolicyInput,
  validationResults?: PackagePolicyValidationResults
): string[] => {
  const dataset = input.streams[0]?.data_stream.dataset;
  if (!dataset) {
    return [];
  }
  // Only the AWS stream declares aws.regions, so no other input's results can hold errors for it.
  for (const inputResults of Object.values(validationResults?.inputs ?? {})) {
    const errors = inputResults.streams?.[dataset]?.vars?.[AWS_REGIONS_VAR_NAME];
    if (errors?.length) {
      return errors;
    }
  }
  return [];
};

/** Lets the user choose the AWS regions to scan, when the installed package declares aws.regions. */
export const AwsRegionsField = ({
  input,
  newPolicy,
  updatePolicy,
  regionsVarDef,
  validationResults,
}: AwsRegionsFieldProps): JSX.Element | null => {
  const { awsPolicyType } = useCloudSetup();

  if (!regionsVarDef) {
    return null;
  }

  const errors = getAwsRegionsErrors(input, validationResults);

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
          errors={errors}
          forceShowErrors={errors.length > 0}
        />
      </Suspense>
    </div>
  );
};

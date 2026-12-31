/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { I18nProvider } from '@kbn/i18n-react';
import type { PackagePolicyValidationResults } from '@kbn/fleet-plugin/common/services';
import type {
  NewPackagePolicy,
  NewPackagePolicyInput,
  RegistryVarsEntry,
} from '@kbn/fleet-plugin/common';
import { AwsRegionsField } from './aws_regions_field';
import { AWS_REGIONS_FIELD_TEST_SUBJ, AWS_REGIONS_VAR_NAME } from '../constants';
import { useCloudSetup } from '../hooks/use_cloud_setup_context';
import { createAwsCloudSetupMock } from '../test/cloud_setup_mocks';

// Stand-in for Fleet's multi-value text field: one input per value, or one empty input when
// there is none. Editing a row reports the whole list, dropping only a trailing empty row, like
// Fleet's MultiTextInput. Errors show when forceShowErrors is set, like Fleet's field before the
// user has touched it.
jest.mock('@kbn/fleet-plugin/public', () => ({
  LazyPackagePolicyInputVarField: ({
    varDef,
    value,
    onChange,
    errors,
    forceShowErrors,
  }: {
    varDef: RegistryVarsEntry;
    value: string[];
    onChange: (newValue: string[]) => void;
    errors?: string[] | null;
    forceShowErrors?: boolean;
  }) => {
    const rows = value.length > 0 ? value : [''];
    return (
      <div>
        <span>{varDef.title}</span>
        <span>{varDef.description}</span>
        {rows.map((row, index) => (
          <input
            key={index}
            aria-label={`${varDef.title} ${index + 1}`}
            value={row}
            onChange={(event) => {
              const nextRows = [...rows];
              nextRows[index] = event.target.value;
              onChange(nextRows[nextRows.length - 1] === '' ? nextRows.slice(0, -1) : nextRows);
            }}
          />
        ))}
        {forceShowErrors && errors?.map((error) => <span key={error}>{error}</span>)}
      </div>
    );
  },
}));

jest.mock('../hooks/use_cloud_setup_context');

const mockUseCloudSetup = useCloudSetup as jest.Mock;
const mockUpdatePolicy = jest.fn();

const AWS_POLICY_TYPE = 'cloudbeat/cis_aws';
const REGIONS_TITLE = 'Regions to scan';
const REGIONS_DESCRIPTION = 'AWS regions to scan, for example eu-west-1.';
const FINDINGS_DATASET = 'cloud_security_posture.findings';
const QUOTE_STRING_ERROR =
  'Strings starting with special YAML characters like * or & need to be enclosed in double quotes.';

const regionsVarDef: RegistryVarsEntry = {
  name: AWS_REGIONS_VAR_NAME,
  type: 'text',
  title: REGIONS_TITLE,
  description: REGIONS_DESCRIPTION,
  multi: true,
  required: false,
};

const createValidationResults = (
  inputs: PackagePolicyValidationResults['inputs']
): PackagePolicyValidationResults => ({
  name: null,
  description: null,
  namespace: null,
  additional_datastreams_permissions: null,
  condition: null,
  inputs,
});

// Fleet's results for the AWS input; only the AWS stream declares aws.regions.
const awsInputResults = (regionsErrors: string[] | null) => ({
  streams: {
    [FINDINGS_DATASET]: {
      vars: { 'aws.account_type': null, [AWS_REGIONS_VAR_NAME]: regionsErrors },
    },
  },
});

const createInput = (regions?: string[]): NewPackagePolicyInput => ({
  type: AWS_POLICY_TYPE,
  policy_template: 'cspm',
  enabled: true,
  streams: [
    {
      enabled: true,
      data_stream: { type: 'logs', dataset: FINDINGS_DATASET },
      vars: {
        'aws.account_type': { value: 'single-account', type: 'text' },
        ...(regions && { [AWS_REGIONS_VAR_NAME]: { value: regions, type: 'text' } }),
      },
    },
  ],
});

const createPolicy = (input: NewPackagePolicyInput): NewPackagePolicy => ({
  name: 'cspm-1',
  namespace: 'default',
  enabled: true,
  policy_id: 'agent-policy-1',
  policy_ids: ['agent-policy-1'],
  inputs: [input],
});

const renderField = ({
  isRegionsDeclared = true,
  regions,
  validationResults,
}: {
  isRegionsDeclared?: boolean;
  regions?: string[];
  validationResults?: PackagePolicyValidationResults;
} = {}) => {
  const input = createInput(regions);
  return render(
    <I18nProvider>
      <AwsRegionsField
        input={input}
        newPolicy={createPolicy(input)}
        updatePolicy={mockUpdatePolicy}
        regionsVarDef={isRegionsDeclared ? regionsVarDef : undefined}
        validationResults={validationResults}
      />
    </I18nProvider>
  );
};

describe('AwsRegionsField', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockUseCloudSetup.mockReturnValue(createAwsCloudSetupMock({ awsPolicyType: AWS_POLICY_TYPE }));
  });

  it('renders nothing when the package does not declare aws.regions', () => {
    renderField({ isRegionsDeclared: false });

    expect(screen.queryByTestId(AWS_REGIONS_FIELD_TEST_SUBJ)).not.toBeInTheDocument();
  });

  it('renders the field with no values when the policy has no regions', async () => {
    renderField();

    expect(await screen.findByTestId(AWS_REGIONS_FIELD_TEST_SUBJ)).toBeInTheDocument();
    expect(screen.getByText(REGIONS_TITLE)).toBeInTheDocument();
    expect(screen.getByText(REGIONS_DESCRIPTION)).toBeInTheDocument();
    expect(screen.getByRole('textbox')).toHaveValue('');
  });

  it('shows every region set on the policy', async () => {
    renderField({ regions: ['eu-west-1', 'us-east-1'] });

    expect(await screen.findByDisplayValue('eu-west-1')).toBeInTheDocument();
    expect(screen.getByDisplayValue('us-east-1')).toBeInTheDocument();
  });

  it('writes a typed region to the policy', async () => {
    renderField();

    const regionInput = await screen.findByRole('textbox');
    fireEvent.change(regionInput, { target: { value: 'eu-west-1' } });

    expect(mockUpdatePolicy).toHaveBeenCalledTimes(1);
    const { updatedPolicy } = mockUpdatePolicy.mock.calls[0][0];
    expect(updatedPolicy.inputs[0].streams[0].vars[AWS_REGIONS_VAR_NAME].value).toEqual([
      'eu-west-1',
    ]);
    // The account type set before is kept.
    expect(updatedPolicy.inputs[0].streams[0].vars['aws.account_type'].value).toBe(
      'single-account'
    );
  });

  it('writes a blank row in the middle of the list to the policy as is', async () => {
    renderField({ regions: ['eu-west-1', 'us-east-1'] });

    fireEvent.change(await screen.findByDisplayValue('eu-west-1'), { target: { value: '' } });

    expect(mockUpdatePolicy).toHaveBeenCalledTimes(1);
    const { updatedPolicy } = mockUpdatePolicy.mock.calls[0][0];
    expect(updatedPolicy.inputs[0].streams[0].vars[AWS_REGIONS_VAR_NAME].value).toEqual([
      '',
      'us-east-1',
    ]);
  });

  it("shows Fleet's validation errors for aws.regions", async () => {
    renderField({
      regions: ['*-west-1'],
      validationResults: createValidationResults({
        [`cspm-${AWS_POLICY_TYPE}`]: awsInputResults([QUOTE_STRING_ERROR]),
      }),
    });

    expect(await screen.findByText(QUOTE_STRING_ERROR)).toBeInTheDocument();
  });

  it('finds the aws.regions errors when another input has results for the same dataset', async () => {
    renderField({
      regions: ['*-west-1'],
      validationResults: createValidationResults({
        // GCP shares the findings dataset but its stream does not declare aws.regions.
        'cspm-cloudbeat/cis_gcp': {
          streams: { [FINDINGS_DATASET]: { vars: { 'gcp.account_type': null } } },
        },
        [`cspm-${AWS_POLICY_TYPE}`]: awsInputResults([QUOTE_STRING_ERROR]),
      }),
    });

    expect(await screen.findByText(QUOTE_STRING_ERROR)).toBeInTheDocument();
  });

  it('shows no error when Fleet reports none for aws.regions', async () => {
    renderField({
      regions: ['eu-west-1'],
      validationResults: createValidationResults({
        [`cspm-${AWS_POLICY_TYPE}`]: awsInputResults(null),
      }),
    });

    expect(await screen.findByDisplayValue('eu-west-1')).toBeInTheDocument();
    expect(screen.queryByText(QUOTE_STRING_ERROR)).not.toBeInTheDocument();
  });
});

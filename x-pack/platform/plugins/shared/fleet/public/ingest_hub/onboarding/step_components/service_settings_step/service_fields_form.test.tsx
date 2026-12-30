/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import { LazyPackagePolicyInputVarField } from '../../../../components/lazy_package_policy_input_var_field';
import { I18nProvider } from '@kbn/i18n-react';

jest.mock('../../../../components/lazy_package_policy_input_var_field', () => ({
  ...jest.requireActual('../../../../components/lazy_package_policy_input_var_field'),
  LazyPackagePolicyInputVarField: jest.fn(() => null),
}));
jest.mock('../../../../components/data_stream_type_selector', () => ({
  ...jest.requireActual('../../../../components/data_stream_type_selector'),
  DataStreamTypeSelector: jest.fn(() => null),
}));
jest.mock('../../../../hooks/use_request/data_stream', () => ({
  ...jest.requireActual('../../../../hooks/use_request/data_stream'),
  useGetDataStreams: jest.fn(() => ({ data: undefined })),
}));

import { ServiceFieldsForm } from './service_fields_form';
import type { AwsServiceMatrixEntry } from '../../aws_service_matrix';

function renderForm(
  service: AwsServiceMatrixEntry,
  props: Partial<React.ComponentProps<typeof ServiceFieldsForm>> = {}
) {
  const onFieldChange = jest.fn();
  const onInputToggle = jest.fn();
  const result = render(
    <I18nProvider>
      <ServiceFieldsForm
        service={service}
        varsByDataStream={{}}
        globalRegion="us-east-1"
        onFieldChange={onFieldChange}
        onInputToggle={onInputToggle}
        {...props}
      />
    </I18nProvider>
  );
  return { ...result, onFieldChange, onInputToggle };
}

// ─── Multi-DS flat input-toggle rendering ────────────────────────────────────

describe('ServiceFieldsForm — multi-DS flat input-toggle rendering', () => {
  // Two data streams:
  //   ds_a: one input (aws-s3), defaultEnabled
  //   ds_b: two inputs (aws-s3, aws-cloudwatch), only aws-s3 defaultEnabled
  const MULTI_DS_SERVICE: AwsServiceMatrixEntry = {
    id: 'test_multi',
    name: 'Test Multi DS',
    signalTypes: ['logs'],
    dataStreams: ['ds_a', 'ds_b'],
    packageName: 'aws',
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
    inputs: ['aws-s3', 'aws-cloudwatch'],
    defaultEnabled: true,
    defaultEnabledInputs: ['aws-s3'],
    showInUI: true,
    isManifestLoaded: true,
    isManifestError: false,
    isStaticAgentBasedOnly: false,
    varDefsByDataStream: {
      ds_a: {
        title: 'DS A Logs',
        type: 'logs',
        inputs: ['aws-s3'],
        defaultEnabledInputs: ['aws-s3'],
        varDefsByInput: {},
      },
      ds_b: {
        title: 'DS B Logs',
        type: 'logs',
        inputs: ['aws-s3', 'aws-cloudwatch'],
        defaultEnabledInputs: ['aws-s3'],
        varDefsByInput: {},
      },
    },
  };

  it('renders one switch per (dsId, input) combination in flat order', () => {
    renderForm(MULTI_DS_SERVICE);
    // ds_a has 1 input, ds_b has 2 → 3 switches total
    const switches = screen.getAllByRole('switch');
    expect(switches).toHaveLength(3);
  });

  it('uses data-test-subj serviceSettingsFlyout-inputToggle-{dsId}-{input}', () => {
    const { getByTestId } = renderForm(MULTI_DS_SERVICE);
    expect(getByTestId('serviceSettingsFlyout-inputToggle-ds_a-aws-s3')).toBeInTheDocument();
    expect(getByTestId('serviceSettingsFlyout-inputToggle-ds_b-aws-s3')).toBeInTheDocument();
    expect(
      getByTestId('serviceSettingsFlyout-inputToggle-ds_b-aws-cloudwatch')
    ).toBeInTheDocument();
  });

  it('uses DS title as label when DS has only one input', () => {
    renderForm(MULTI_DS_SERVICE);
    // ds_a has 1 input → label span shows only the DS title
    expect(screen.getByText('DS A Logs')).toBeInTheDocument();
  });

  it('uses "DS title — input label" when DS has multiple inputs', () => {
    renderForm(MULTI_DS_SERVICE);
    // ds_b has 2 inputs → label spans show "DS B Logs — <transport>"
    expect(screen.getByText('DS B Logs — Collect logs via S3')).toBeInTheDocument();
    expect(screen.getByText('DS B Logs — Collect logs via CloudWatch')).toBeInTheDocument();
  });

  it('checks inputs listed in defaultEnabledInputs and unchecks the rest', () => {
    renderForm(MULTI_DS_SERVICE);
    const s3SwitchA = screen.getByTestId('serviceSettingsFlyout-inputToggle-ds_a-aws-s3');
    const s3SwitchB = screen.getByTestId('serviceSettingsFlyout-inputToggle-ds_b-aws-s3');
    const cwSwitchB = screen.getByTestId('serviceSettingsFlyout-inputToggle-ds_b-aws-cloudwatch');
    expect(s3SwitchA).toBeChecked();
    expect(s3SwitchB).toBeChecked();
    expect(cwSwitchB).not.toBeChecked();
  });

  it('calls onInputToggle with (dsId, input, boolean) when a switch is toggled', () => {
    const { onInputToggle } = renderForm(MULTI_DS_SERVICE);
    const cwSwitch = screen.getByTestId('serviceSettingsFlyout-inputToggle-ds_b-aws-cloudwatch');
    fireEvent.click(cwSwitch);
    expect(onInputToggle).toHaveBeenCalledWith('ds_b', 'aws-cloudwatch', true);
  });

  it('honours stored enabledInputs from varsByDataStream over defaults', () => {
    renderForm(MULTI_DS_SERVICE, {
      varsByDataStream: {
        ds_b: { enabledInputs: ['aws-cloudwatch'], varsByInput: {} },
      },
    });
    const s3SwitchB = screen.getByTestId('serviceSettingsFlyout-inputToggle-ds_b-aws-s3');
    const cwSwitchB = screen.getByTestId('serviceSettingsFlyout-inputToggle-ds_b-aws-cloudwatch');
    expect(s3SwitchB).not.toBeChecked();
    expect(cwSwitchB).toBeChecked();
  });
});

describe('ServiceFieldsForm — ECF single-DS multi-input trigger vars', () => {
  const ECF_SERVICE: AwsServiceMatrixEntry = {
    id: 'cloudtrail',
    name: 'AWS CloudTrail',
    signalTypes: ['logs'],
    dataStreams: ['cloudtrail'],
    packageName: 'aws',
    deploymentMethods: [{ method: 'ecf', preferred: true }],
    settingsScope: 'ecf',
    inputs: ['aws-s3', 'aws-cloudwatch'],
    requiredConfig: ['bucket_arn', 'log_group_arn'],
    defaultEnabled: true,
    defaultEnabledInputs: ['aws-s3', 'aws-cloudwatch'],
    showInUI: true,
    isManifestLoaded: true,
    isManifestError: false,
    isStaticAgentBasedOnly: false,
    varDefsByDataStream: {
      cloudtrail: {
        title: 'CloudTrail',
        type: 'logs',
        inputs: ['aws-s3', 'aws-cloudwatch'],
        defaultEnabledInputs: ['aws-s3', 'aws-cloudwatch'],
        requiredConfig: ['bucket_arn', 'log_group_arn'],
        varDefsByInput: {
          'aws-s3': {
            bucket_arn: {
              name: 'bucket_arn',
              type: 'text',
              title: 'Bucket ARN',
              required: true,
              show_user: true,
            },
          },
          'aws-cloudwatch': {
            log_group_arn: {
              name: 'log_group_arn',
              type: 'text',
              title: 'Log Group ARN',
              required: true,
              show_user: true,
            },
          },
        },
      },
    },
    varDefsByInput: {
      'aws-s3': {
        bucket_arn: {
          name: 'bucket_arn',
          type: 'text',
          title: 'Bucket ARN',
          required: true,
          show_user: true,
        },
      },
      'aws-cloudwatch': {
        log_group_arn: {
          name: 'log_group_arn',
          type: 'text',
          title: 'Log Group ARN',
          required: true,
          show_user: true,
        },
      },
    },
  };

  beforeEach(() => {
    (LazyPackagePolicyInputVarField as unknown as jest.Mock).mockClear();
  });

  it('shows both ECF inputs enabled by default for a single data stream', () => {
    renderForm(ECF_SERVICE);
    expect(screen.getByTestId('serviceSettingsFlyout-inputToggle-aws-s3')).toBeChecked();
    expect(screen.getByTestId('serviceSettingsFlyout-inputToggle-aws-cloudwatch')).toBeChecked();
  });

  it('forces ECF trigger vars to multi-value fields for the no-duplicate flow', () => {
    renderForm(ECF_SERVICE);
    const varDefs = (LazyPackagePolicyInputVarField as unknown as jest.Mock).mock.calls.map(
      ([props]) => props.varDef
    );

    const bucketVar = varDefs.find((v: { name?: string }) => v.name === 'bucket_arn');
    const logGroupVar = varDefs.find((v: { name?: string }) => v.name === 'log_group_arn');

    expect(bucketVar).toMatchObject({ multi: true, required: true });
    expect(logGroupVar).toMatchObject({ multi: true, required: true });
  });
});

describe('ServiceFieldsForm — agent-based "at least one source" hint', () => {
  const optional = (name: string, title: string) => ({
    name,
    type: 'text' as const,
    title,
    required: false,
    show_user: true,
  });
  const varDefsByInput = {
    'aws-s3': {
      bucket_arn: optional('bucket_arn', 'Bucket ARN'),
      queue_url: optional('queue_url', 'Queue URL'),
    },
  };
  const AGENT_VIEW: AwsServiceMatrixEntry = {
    id: 'waf',
    name: 'AWS WAF',
    signalTypes: ['logs'],
    dataStreams: ['waf'],
    packageName: 'aws',
    deploymentMethods: [{ method: 'ecf', preferred: true }],
    inputs: ['aws-s3'],
    optionalConfig: ['bucket_arn', 'queue_url'],
    defaultEnabled: true,
    defaultEnabledInputs: ['aws-s3'],
    showInUI: true,
    isManifestLoaded: true,
    isManifestError: false,
    isStaticAgentBasedOnly: false,
    ecfSettings: {
      requiredConfig: ['bucket_arn'],
      dataStreams: ['waf'],
      inputs: ['aws-s3'],
      defaultEnabledInputs: ['aws-s3'],
    },
    varDefsByInput,
    varDefsByDataStream: {
      waf: {
        type: 'logs',
        inputs: ['aws-s3'],
        defaultEnabledInputs: ['aws-s3'],
        varDefsByInput,
      },
    },
  };

  const withBucket = (bucket_arn: string) => ({
    waf: { enabledInputs: ['aws-s3'], varsByInput: { 'aws-s3': { bucket_arn } } },
  });

  it('names the source fields while none is filled', () => {
    renderForm(AGENT_VIEW, { varsByDataStream: withBucket('') });
    expect(screen.getByTestId('serviceSettingsFlyout-sourceRequiredHint')).toHaveTextContent(
      'Provide at least one of: Bucket ARN, Queue URL.'
    );
  });

  it('clears the hint once a source is filled', () => {
    renderForm(AGENT_VIEW, { varsByDataStream: withBucket('arn:aws:s3:::b') });
    expect(
      screen.queryByTestId('serviceSettingsFlyout-sourceRequiredHint')
    ).not.toBeInTheDocument();
  });

  it('names the source fields for a service without an ECF route', () => {
    renderForm(
      {
        ...AGENT_VIEW,
        deploymentMethods: [{ method: 'managed_integration', preferred: true }],
        ecfSettings: undefined,
      },
      { varsByDataStream: withBucket('') }
    );
    expect(screen.getByTestId('serviceSettingsFlyout-sourceRequiredHint')).toHaveTextContent(
      'Provide at least one of: Bucket ARN, Queue URL.'
    );
  });

  it('keeps the manifest help text and single-value field for trigger vars', () => {
    (LazyPackagePolicyInputVarField as unknown as jest.Mock).mockClear();
    const description = "Mandatory if the 'Collect logs via S3 Bucket' switch is on.";
    const withDescription = {
      'aws-s3': {
        ...varDefsByInput['aws-s3'],
        bucket_arn: { ...varDefsByInput['aws-s3'].bucket_arn, description },
      },
    };
    renderForm(
      {
        ...AGENT_VIEW,
        varDefsByInput: withDescription,
        varDefsByDataStream: {
          waf: {
            ...AGENT_VIEW.varDefsByDataStream!.waf,
            optionalConfig: ['bucket_arn', 'queue_url'],
            varDefsByInput: withDescription,
          },
        },
      },
      { varsByDataStream: withBucket('') }
    );
    const bucketVar = (LazyPackagePolicyInputVarField as unknown as jest.Mock).mock.calls
      .map(([props]) => props.varDef)
      .find((v: { name?: string }) => v.name === 'bucket_arn');

    expect(bucketVar).toMatchObject({ description, required: false });
    expect(bucketVar.multi).not.toBe(true);
  });

  it('shows no hint in the ECF view, which enforces the ARN as required instead', () => {
    renderForm(
      { ...AGENT_VIEW, settingsScope: 'ecf', requiredConfig: ['bucket_arn'] },
      {
        varsByDataStream: withBucket(''),
      }
    );
    expect(
      screen.queryByTestId('serviceSettingsFlyout-sourceRequiredHint')
    ).not.toBeInTheDocument();
  });
});

describe('ServiceFieldsForm — stream-level var_groups', () => {
  const text = (name: string, title: string, show_user = true) => ({
    name,
    type: 'text' as const,
    title,
    required: false,
    show_user,
  });
  const varDefsByInput = {
    'aws-cloudwatch': {
      log_group_arn: text('log_group_arn', 'Log Group ARN'),
      log_group_name: text('log_group_name', 'Log Group Name', false),
      log_group_name_prefix: text('log_group_name_prefix', 'Log Group Name Prefix', false),
      region_name: text('region_name', 'Region Name', false),
    },
  };
  const varGroupsByInput = {
    'aws-cloudwatch': [
      {
        name: 'log_group_source',
        title: 'Log group',
        selector_title: 'Identify the log group by',
        required: true,
        options: [
          { name: 'log_group_arn', title: 'Log Group ARN', vars: ['log_group_arn'] },
          {
            name: 'log_group_name',
            title: 'Log Group Name',
            vars: ['log_group_name', 'region_name'],
          },
          {
            name: 'log_group_name_prefix',
            title: 'Log Group Name Prefix',
            vars: ['log_group_name_prefix', 'region_name'],
          },
        ],
      },
    ],
  };
  const MQ_VIEW: AwsServiceMatrixEntry = {
    id: 'amazon_mq',
    name: 'Amazon MQ',
    signalTypes: ['logs'],
    dataStreams: ['activemq_audit_logs'],
    packageName: 'aws_mq',
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
    inputs: ['aws-cloudwatch'],
    optionalConfig: ['log_group_arn', 'log_group_name', 'log_group_name_prefix', 'region_name'],
    defaultEnabled: true,
    defaultEnabledInputs: ['aws-cloudwatch'],
    showInUI: true,
    isManifestLoaded: true,
    isManifestError: false,
    isStaticAgentBasedOnly: false,
    varDefsByInput,
    varGroupsByInput,
    varDefsByDataStream: {
      activemq_audit_logs: {
        type: 'logs',
        inputs: ['aws-cloudwatch'],
        defaultEnabledInputs: ['aws-cloudwatch'],
        optionalConfig: ['log_group_arn', 'log_group_name', 'log_group_name_prefix', 'region_name'],
        varDefsByInput,
        varGroupsByInput,
      },
    },
  };
  const selector = () =>
    screen.getByTestId(
      'serviceSettingsFlyout-aws-cloudwatch-varGroup-log_group_source'
    ) as HTMLSelectElement;
  const renderedVarNames = () => [
    ...new Set(
      (LazyPackagePolicyInputVarField as unknown as jest.Mock).mock.calls.map(
        ([props]) => props.varDef.name
      )
    ),
  ];

  beforeEach(() => {
    (LazyPackagePolicyInputVarField as unknown as jest.Mock).mockClear();
  });

  it("renders the selector on the first option with only that option's var", () => {
    renderForm(MQ_VIEW);
    expect(selector().value).toBe('log_group_arn');
    expect(renderedVarNames()).toEqual(['log_group_arn']);
    // The manifest group governs the source: no hard-coded "at least one of" hint.
    expect(
      screen.queryByTestId('serviceSettingsFlyout-sourceRequiredHint')
    ).not.toBeInTheDocument();
  });

  it("follows the stored option and requires that option's var", () => {
    renderForm(MQ_VIEW, {
      varsByDataStream: {
        activemq_audit_logs: {
          enabledInputs: ['aws-cloudwatch'],
          varsByInput: {},
          varGroupSelectionsByInput: { 'aws-cloudwatch': { log_group_source: 'log_group_name' } },
        },
      },
    });
    expect(selector().value).toBe('log_group_name');
    expect(renderedVarNames()).toEqual(['log_group_name']);
    expect(screen.getByTestId('serviceSettingsFlyout-requiredHint')).toBeInTheDocument();
    const [props] = (LazyPackagePolicyInputVarField as unknown as jest.Mock).mock.calls[0];
    expect(props.errors).toEqual(['This field is required.']);
    // Fleet's field drops its "Optional" label for this flag; the manifest still says optional.
    expect(props.isRequiredByVarGroup).toBe(true);
    expect(props.varDef.required).toBe(false);
  });

  it('reports a selection change to the parent', () => {
    const onVarGroupSelectionChange = jest.fn();
    renderForm(MQ_VIEW, { onVarGroupSelectionChange });
    fireEvent.change(selector(), { target: { value: 'log_group_name_prefix' } });
    expect(onVarGroupSelectionChange).toHaveBeenCalledWith(
      'activemq_audit_logs',
      'aws-cloudwatch',
      'log_group_source',
      'log_group_name_prefix'
    );
  });
});

describe('ServiceFieldsForm — data_stream.dataset onChange extraction', () => {
  const DATASET_SERVICE: AwsServiceMatrixEntry = {
    id: 'test_otel',
    name: 'Test OTel',
    packageName: 'aws',
    dataStreams: ['otel_logs'],
    inputs: ['aws-s3'],
    showInUI: true,
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
    varDefsByDataStream: {
      otel_logs: {
        title: 'OTel Logs',
        type: 'logs',
        inputs: ['aws-s3'],
        defaultEnabledInputs: ['aws-s3'],
        requiredConfig: ['data_stream.dataset'],
        varDefsByInput: {
          'aws-s3': {
            'data_stream.dataset': {
              name: 'data_stream.dataset',
              type: 'text',
              title: 'Dataset',
              show_user: true,
            },
          },
        },
      },
    },
  } as unknown as AwsServiceMatrixEntry;

  beforeEach(() => {
    (LazyPackagePolicyInputVarField as unknown as jest.Mock).mockClear();
  });

  it('extracts .dataset string from DatasetComponent object instead of stringifying it', () => {
    const { onFieldChange } = renderForm(DATASET_SERVICE);
    const varFieldCall = (LazyPackagePolicyInputVarField as unknown as jest.Mock).mock.calls.find(
      ([props]: [{ varDef?: { name?: string }; onChange?: (v: unknown) => void }]) =>
        props.varDef?.name === 'data_stream.dataset'
    );
    expect(varFieldCall).toBeDefined();
    const { onChange } = varFieldCall![0] as { onChange: (val: unknown) => void };
    onChange({ dataset: 'my-custom-dataset', package: 'aws' });
    expect(onFieldChange).toHaveBeenCalledWith(
      'otel_logs',
      'aws-s3',
      'data_stream.dataset',
      'my-custom-dataset'
    );
  });
});

describe('ServiceFieldsForm — VarField onChange suppression', () => {
  // Service with a text field that has a manifest default ('manifest-default').
  // When the draft is empty the effective displayed value is that default; clearing
  // it must still fire onFieldChange even though the raw draft entry is undefined.
  const DEFAULT_SERVICE: AwsServiceMatrixEntry = {
    id: 'test_default',
    name: 'Test Default',
    packageName: 'aws',
    dataStreams: ['logs'],
    inputs: ['aws-s3'],
    showInUI: true,
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
    varDefsByDataStream: {
      logs: {
        title: 'Logs',
        type: 'logs',
        inputs: ['aws-s3'],
        defaultEnabledInputs: ['aws-s3'],
        requiredConfig: [],
        optionalConfig: ['my_field'],
        varDefsByInput: {
          'aws-s3': {
            my_field: {
              name: 'my_field',
              type: 'text',
              default: 'manifest-default',
              show_user: true,
            },
          },
        },
      },
    },
  } as unknown as AwsServiceMatrixEntry;

  function getVarFieldOnChange() {
    const varFieldCall = (LazyPackagePolicyInputVarField as unknown as jest.Mock).mock.calls.find(
      ([props]: [{ varDef?: { name?: string } }]) => props.varDef?.name === 'my_field'
    );
    expect(varFieldCall).toBeDefined();
    return varFieldCall![0].onChange as (v: unknown) => void;
  }

  beforeEach(() => {
    (LazyPackagePolicyInputVarField as unknown as jest.Mock).mockClear();
  });

  it('fires onFieldChange when clearing an untouched field with a manifest default', () => {
    // Draft is empty — the field shows 'manifest-default' via toTyped but no draft entry exists.
    const { onFieldChange } = renderForm(DEFAULT_SERVICE);
    getVarFieldOnChange()('');
    expect(onFieldChange).toHaveBeenCalledWith('logs', 'aws-s3', 'my_field', '');
  });

  it('suppresses onFieldChange when new value matches the effective displayed value', () => {
    // User re-types the exact manifest default — no actual change.
    const { onFieldChange } = renderForm(DEFAULT_SERVICE);
    getVarFieldOnChange()('manifest-default');
    expect(onFieldChange).not.toHaveBeenCalled();
  });
});

describe('ServiceFieldsForm — dedicated index template switch', () => {
  const SWITCH = 'serviceSettingsFlyout-createDatasetTemplatesSwitch';
  const DATASET_SERVICE = {
    id: 'test_otel',
    name: 'Test OTel',
    packageName: 'aws',
    dataStreams: ['otel_logs'],
    inputs: ['aws-s3'],
    showInUI: true,
    deploymentMethods: [{ method: 'managed_integration', preferred: true }],
    varDefsByDataStream: {
      otel_logs: {
        title: 'OTel Logs',
        type: 'logs',
        inputs: ['aws-s3'],
        defaultEnabledInputs: ['aws-s3'],
        requiredConfig: ['data_stream.dataset'],
        varDefsByInput: {
          'aws-s3': {
            'data_stream.dataset': {
              name: 'data_stream.dataset',
              type: 'text',
              title: 'Dataset',
              show_user: true,
              default: 'aws.test',
            },
          },
        },
      },
    },
  } as unknown as AwsServiceMatrixEntry;

  const varsWithDataset = (dataset: string) => ({
    otel_logs: {
      enabledInputs: ['aws-s3'],
      varsByInput: { 'aws-s3': { 'data_stream.dataset': dataset } },
    },
  });

  it('is offered at the manifest default dataset, as Fleet does for an input package', () => {
    const { getByTestId } = renderForm(DATASET_SERVICE, {
      varsByDataStream: varsWithDataset('aws.test'),
      onCreateDatasetTemplatesChange: jest.fn(),
    });
    expect(getByTestId(SWITCH)).toBeChecked();
  });

  it('is offered before the dataset is touched, which shows the manifest default', () => {
    const { getByTestId } = renderForm(DATASET_SERVICE, {
      varsByDataStream: {},
      onCreateDatasetTemplatesChange: jest.fn(),
    });
    expect(getByTestId(SWITCH)).toBeInTheDocument();
  });

  it('is offered for a custom dataset', () => {
    const { getByTestId } = renderForm(DATASET_SERVICE, {
      varsByDataStream: varsWithDataset('aws.prod'),
      onCreateDatasetTemplatesChange: jest.fn(),
    });
    expect(getByTestId(SWITCH)).toBeChecked();
  });

  it('is hidden for the generic dataset, where Fleet shows no switch', () => {
    const { queryByTestId } = renderForm(DATASET_SERVICE, {
      varsByDataStream: varsWithDataset('generic'),
      onCreateDatasetTemplatesChange: jest.fn(),
    });
    expect(queryByTestId(SWITCH)).toBeNull();
  });

  it('shows the value it is given and reports a change', () => {
    const onCreateDatasetTemplatesChange = jest.fn();
    const { getByTestId } = renderForm(DATASET_SERVICE, {
      varsByDataStream: varsWithDataset('aws.prod'),
      createDatasetTemplates: false,
      onCreateDatasetTemplatesChange,
    });
    expect(getByTestId(SWITCH)).not.toBeChecked();
    fireEvent.click(getByTestId(SWITCH));
    expect(onCreateDatasetTemplatesChange).toHaveBeenCalledWith(true);
  });

  it('is hidden for a deployed service, where Fleet ignores the flag on update', () => {
    const { queryByTestId } = renderForm(DATASET_SERVICE, {
      varsByDataStream: varsWithDataset('aws.prod'),
      onCreateDatasetTemplatesChange: jest.fn(),
      isDeployed: true,
    });
    expect(queryByTestId(SWITCH)).toBeNull();
  });

  it('says which other services the choice applies to, and nothing when there are none', () => {
    const shared = renderForm(DATASET_SERVICE, {
      varsByDataStream: varsWithDataset('aws.prod'),
      onCreateDatasetTemplatesChange: jest.fn(),
      datasetTemplatesSharedWith: ['Amazon Lambda', 'Amazon RDS'],
    });
    expect(
      shared.getByTestId('serviceSettingsFlyout-createDatasetTemplatesShared')
    ).toHaveTextContent('Amazon Lambda, Amazon RDS');
    shared.unmount();

    const alone = renderForm(DATASET_SERVICE, {
      varsByDataStream: varsWithDataset('aws.prod'),
      onCreateDatasetTemplatesChange: jest.fn(),
      datasetTemplatesSharedWith: [],
    });
    expect(alone.queryByTestId('serviceSettingsFlyout-createDatasetTemplatesShared')).toBeNull();
  });
});

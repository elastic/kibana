/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { useController } from 'react-hook-form';
import type { EuiSuperSelectOption } from '@elastic/eui';
import {
  EuiButtonGroup,
  EuiFieldPassword,
  EuiFieldText,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiIcon,
  EuiIconTip,
  EuiPanel,
  EuiSpacer,
  EuiSuperSelect,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { getDestinationTypeIcon, getDestinationTypeLabel } from './destination_type_config';
import { S3RoleTrustPanel } from './s3_role_trust_panel';
import { useS3RoleTrust } from './use_s3_role_arn_auth';
import type {
  DestinationCreationFormData,
  DestinationType,
  S3AuthMethod,
  S3FieldsErrors,
} from './types';

type S3Field = 'region' | 'bucket' | 'prefix' | 'accessKeyId' | 'secretAccessKey' | 'roleArn';

interface S3FieldsProps {
  errors: S3FieldsErrors;
  disabled: boolean;
}

/** The storage providers the form offers. Each shows the icon and the label of its destination type. */
const PROVIDER_TYPES: readonly DestinationType[] = ['s3'];

const PROVIDER_OPTIONS: Array<EuiSuperSelectOption<string>> = PROVIDER_TYPES.map((type) => ({
  value: type,
  inputDisplay: (
    <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type={getDestinationTypeIcon(type)} aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem>{getDestinationTypeLabel(type)}</EuiFlexItem>
    </EuiFlexGroup>
  ),
}));

const OPTIONAL_LABEL = i18n.translate('xpack.streams.destinations.s3OptionalLabel', {
  defaultMessage: 'Optional',
});

const PROVIDER_LABEL = i18n.translate('xpack.streams.destinations.s3ProviderLabel', {
  defaultMessage: 'Provider',
});

const BUCKET_ERROR_MESSAGES: Record<NonNullable<S3FieldsErrors['bucket']>, string> = {
  required: i18n.translate('xpack.streams.destinations.s3BucketRequiredErrorMessage', {
    defaultMessage: 'Enter a bucket name.',
  }),
  invalid: i18n.translate('xpack.streams.destinations.s3BucketInvalidErrorMessage', {
    defaultMessage: 'Bucket names are 3 to 63 characters.',
  }),
};

interface S3FieldDefinition {
  field: S3Field;
  label: string;
  helpText?: string;
  optional?: boolean;
  placeholder?: string;
  getErrorMessage?: (errors: S3FieldsErrors) => string | undefined;
  testSubject: string;
}

const LOCATION_FIELDS: readonly S3FieldDefinition[] = [
  {
    field: 'region',
    label: i18n.translate('xpack.streams.destinations.s3RegionLabel', {
      defaultMessage: 'Region',
    }),
    helpText: i18n.translate('xpack.streams.destinations.s3RegionHelpDescription', {
      defaultMessage: 'AWS region of the bucket.',
    }),
    placeholder: 'us-east-1',
    getErrorMessage: ({ region }) =>
      region
        ? i18n.translate('xpack.streams.destinations.s3RegionRequiredErrorMessage', {
            defaultMessage: 'Enter the AWS region.',
          })
        : undefined,
    testSubject: 'streamsCreateDestinationS3Region',
  },
  {
    field: 'bucket',
    label: i18n.translate('xpack.streams.destinations.s3BucketLabel', {
      defaultMessage: 'Bucket',
    }),
    helpText: i18n.translate('xpack.streams.destinations.s3BucketHelpDescription', {
      defaultMessage: 'The S3 bucket data is written to.',
    }),
    getErrorMessage: ({ bucket }) => (bucket ? BUCKET_ERROR_MESSAGES[bucket] : undefined),
    testSubject: 'streamsCreateDestinationS3Bucket',
  },
  {
    field: 'prefix',
    label: i18n.translate('xpack.streams.destinations.s3PrefixLabel', {
      defaultMessage: 'Prefix',
    }),
    helpText: i18n.translate('xpack.streams.destinations.s3PrefixHelpDescription', {
      defaultMessage: 'Key prefix. Time partitions and object names are appended.',
    }),
    optional: true,
    testSubject: 'streamsCreateDestinationS3Prefix',
  },
];

const KEY_FIELDS: readonly S3FieldDefinition[] = [
  {
    field: 'accessKeyId',
    label: i18n.translate('xpack.streams.destinations.s3AccessKeyIdLabel', {
      defaultMessage: 'Access key ID',
    }),
    getErrorMessage: ({ accessKeyId }) =>
      accessKeyId
        ? i18n.translate('xpack.streams.destinations.s3AccessKeyIdRequiredErrorMessage', {
            defaultMessage: 'Enter an access key ID.',
          })
        : undefined,
    testSubject: 'streamsCreateDestinationS3AccessKeyId',
  },
  {
    field: 'secretAccessKey',
    label: i18n.translate('xpack.streams.destinations.s3SecretAccessKeyLabel', {
      defaultMessage: 'Secret access key',
    }),
    getErrorMessage: ({ secretAccessKey }) =>
      secretAccessKey
        ? i18n.translate('xpack.streams.destinations.s3SecretAccessKeyRequiredErrorMessage', {
            defaultMessage: 'Enter a secret access key.',
          })
        : undefined,
    testSubject: 'streamsCreateDestinationS3SecretAccessKey',
  },
];

const ROLE_ARN_ERROR_MESSAGES: Record<NonNullable<S3FieldsErrors['roleArn']>, string> = {
  required: i18n.translate('xpack.streams.destinations.s3RoleArnRequiredErrorMessage', {
    defaultMessage: 'Enter a role ARN.',
  }),
  invalid: i18n.translate('xpack.streams.destinations.s3RoleArnInvalidErrorMessage', {
    defaultMessage: 'Enter an IAM role ARN, such as arn:aws:iam::123456789012:role/name.',
  }),
};

const ROLE_ARN_FIELD: S3FieldDefinition = {
  field: 'roleArn',
  label: i18n.translate('xpack.streams.destinations.s3RoleArnLabel', {
    defaultMessage: 'Role ARN',
  }),
  helpText: i18n.translate('xpack.streams.destinations.s3RoleArnHelpDescription', {
    defaultMessage:
      'The IAM role the collector assumes to write objects, with a web identity token from the Workload Identity Issuer. No key is stored.',
  }),
  placeholder: 'arn:aws:iam::123456789012:role/name',
  getErrorMessage: ({ roleArn }) => (roleArn ? ROLE_ARN_ERROR_MESSAGES[roleArn] : undefined),
  testSubject: 'streamsCreateDestinationS3RoleArn',
};

const AUTH_METHOD_LEGEND = i18n.translate('xpack.streams.destinations.s3AuthMethodLegend', {
  defaultMessage: 'Authentication',
});

const AUTH_METHOD_OPTIONS: Array<{ id: S3AuthMethod; label: string }> = [
  {
    id: 'role_arn',
    label: i18n.translate('xpack.streams.destinations.s3AuthMethodRoleArn', {
      defaultMessage: 'Role ARN',
    }),
  },
  {
    id: 'access_keys',
    label: i18n.translate('xpack.streams.destinations.s3AuthMethodAccessKeys', {
      defaultMessage: 'Access keys',
    }),
  },
];

const S3FieldRow = ({
  definition: { field, label, helpText, optional, placeholder, getErrorMessage, testSubject },
  errors,
  disabled,
}: S3FieldsProps & { definition: S3FieldDefinition }) => {
  const {
    field: { value, onChange, onBlur, ref },
  } = useController<DestinationCreationFormData, `s3.${S3Field}`>({ name: `s3.${field}` });
  const errorMessage = getErrorMessage?.(errors);
  const inputProps = {
    fullWidth: true,
    value,
    placeholder,
    disabled,
    isInvalid: Boolean(errorMessage),
    onChange,
    onBlur,
    inputRef: ref,
    'data-test-subj': testSubject,
  };
  return (
    <EuiFormRow
      fullWidth
      label={
        helpText ? (
          <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
            <EuiFlexItem grow={false}>{label}</EuiFlexItem>
            <EuiFlexItem grow={false}>
              <EuiIconTip content={helpText} type="question" size="s" color="subdued" />
            </EuiFlexItem>
          </EuiFlexGroup>
        ) : (
          label
        )
      }
      labelAppend={
        optional ? (
          <EuiText size="xs" color="subdued">
            {OPTIONAL_LABEL}
          </EuiText>
        ) : undefined
      }
      isInvalid={Boolean(errorMessage)}
      error={errorMessage}
    >
      {field === 'secretAccessKey' ? (
        <EuiFieldPassword {...inputProps} type="dual" autoComplete="new-password" />
      ) : (
        <EuiFieldText {...inputProps} autoComplete="off" />
      )}
    </EuiFormRow>
  );
};

const S3FieldRows = ({
  definitions,
  errors,
  disabled,
}: S3FieldsProps & { definitions: readonly S3FieldDefinition[] }) => (
  <>
    {definitions.map((definition) => (
      <S3FieldRow
        key={definition.field}
        definition={definition}
        errors={errors}
        disabled={disabled}
      />
    ))}
  </>
);

/** The Role ARN field and its trust values, which are fetched only while these fields are on screen. */
const S3RoleArnFields = ({ errors, disabled }: S3FieldsProps) => {
  const trust = useS3RoleTrust();
  const {
    field: { value: roleArn },
  } = useController<DestinationCreationFormData, 's3.roleArn'>({ name: 's3.roleArn' });
  return (
    <>
      <S3FieldRow definition={ROLE_ARN_FIELD} errors={errors} disabled={disabled} />
      {trust && <S3RoleTrustPanel trust={trust} roleArn={roleArn ?? ''} />}
    </>
  );
};

/** Role ARN or access keys. Both keep what was typed, only the selected one is validated and saved. */
const S3AuthFields = ({ errors, disabled }: S3FieldsProps) => {
  const {
    field: { value: authMethod, onChange },
  } = useController<DestinationCreationFormData, 's3.authMethod'>({ name: 's3.authMethod' });
  return (
    <>
      <EuiFormRow fullWidth>
        <EuiButtonGroup
          legend={AUTH_METHOD_LEGEND}
          options={AUTH_METHOD_OPTIONS}
          idSelected={authMethod ?? 'access_keys'}
          onChange={(id) => onChange(id as S3AuthMethod)}
          isDisabled={disabled}
          buttonSize="compressed"
          isFullWidth
          data-test-subj="streamsCreateDestinationS3AuthMethod"
        />
      </EuiFormRow>
      {authMethod === 'role_arn' ? (
        <S3RoleArnFields errors={errors} disabled={disabled} />
      ) : (
        <S3FieldRows definitions={KEY_FIELDS} errors={errors} disabled={disabled} />
      )}
    </>
  );
};

/** Fields for an Amazon S3 destination (`s3.schema.yaml`). */
export const S3Fields = ({
  errors,
  disabled,
  s3RoleArnAuthEnabled = false,
}: S3FieldsProps & { s3RoleArnAuthEnabled?: boolean }) => (
  <>
    <EuiSuperSelect
      fullWidth
      options={PROVIDER_OPTIONS}
      valueOfSelected="s3"
      onChange={() => undefined}
      disabled={disabled}
      aria-label={PROVIDER_LABEL}
      data-test-subj="streamsCreateDestinationS3Provider"
    />
    <EuiSpacer size="s" />
    <EuiPanel color="subdued" hasShadow={false} paddingSize="m">
      <S3FieldRows definitions={LOCATION_FIELDS} errors={errors} disabled={disabled} />
      {s3RoleArnAuthEnabled ? (
        <S3AuthFields errors={errors} disabled={disabled} />
      ) : (
        <S3FieldRows definitions={KEY_FIELDS} errors={errors} disabled={disabled} />
      )}
    </EuiPanel>
  </>
);

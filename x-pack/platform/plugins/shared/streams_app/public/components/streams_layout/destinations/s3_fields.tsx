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
import type {
  DestinationCreationFormData,
  DestinationType,
  S3DestinationFormData,
  S3FieldsErrors,
} from './types';

type S3Field = keyof S3DestinationFormData;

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

const FIELDS: readonly S3FieldDefinition[] = [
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

/** Fields for an Amazon S3 destination (`s3.schema.yaml`). */
export const S3Fields = ({ errors, disabled }: S3FieldsProps) => (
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
      {FIELDS.map((definition) => (
        <S3FieldRow
          key={definition.field}
          definition={definition}
          errors={errors}
          disabled={disabled}
        />
      ))}
    </EuiPanel>
  </>
);

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { act, renderHook } from '@testing-library/react';
import { createDefaultUnit } from '../../../services/unit_repository';
import { useDestinationCreationForm } from './use_destination_creation_form';

describe('useDestinationCreationForm', () => {
  it('falls back to access keys when the role ARN flag turns off while Role ARN is selected', () => {
    const unitDefinition = createDefaultUnit();
    const { result, rerender } = renderHook(
      ({ s3RoleArnAuthEnabled }) =>
        useDestinationCreationForm({ unitDefinition, s3RoleArnAuthEnabled }),
      { initialProps: { s3RoleArnAuthEnabled: true } }
    );
    act(() => {
      const { setValue } = result.current.methods;
      setValue('storageKind', 'external_storage');
      setValue('destinationName', 'Archive');
      setValue('s3.region', 'us-east-1');
      setValue('s3.bucket', 'streams-s3-e2e-test');
      setValue('s3.roleArn', 'arn:aws:iam::123456789012:role/writer');
    });

    expect(result.current.formData.s3.authMethod).toBe('role_arn');
    expect(result.current.canSubmit).toBe(true);

    rerender({ s3RoleArnAuthEnabled: false });

    expect(result.current.formData.s3.authMethod).toBe('access_keys');
    expect(result.current.canSubmit).toBe(false);
  });

  it('keeps the selected method while the flag stays on', () => {
    const { result, rerender } = renderHook(
      ({ s3RoleArnAuthEnabled }) =>
        useDestinationCreationForm({
          unitDefinition: createDefaultUnit(),
          s3RoleArnAuthEnabled,
        }),
      { initialProps: { s3RoleArnAuthEnabled: true } }
    );

    rerender({ s3RoleArnAuthEnabled: true });

    expect(result.current.formData.s3.authMethod).toBe('role_arn');
  });
});

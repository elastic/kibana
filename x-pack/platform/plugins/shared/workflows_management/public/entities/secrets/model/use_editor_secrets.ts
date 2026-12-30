/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { SecretMetadata } from '@kbn/secrets';
import { useSecrets } from '@kbn/secrets-ui';
import { useSecretsEnabled } from './use_secrets_enabled';

/** The secrets the editor checks and suggests. */
export interface EditorSecrets {
  /** Undefined until the secrets load, or when they fail to: names are then not checked. */
  readonly list?: readonly SecretMetadata[];
}

/** The secrets of the space for the editor, or undefined while secrets are disabled. */
export const useEditorSecrets = (): EditorSecrets | undefined => {
  const enabled = useSecretsEnabled();
  const { data, isSuccess } = useSecrets({ enabled });
  // A failed refetch keeps the previous data, which may be out of date: names are then not checked.
  const list = isSuccess ? data.secrets : undefined;
  return useMemo(() => (enabled ? { list } : undefined), [enabled, list]);
};

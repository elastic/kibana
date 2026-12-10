/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useCallback } from 'react';
import { copyToClipboard } from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { useKibana } from '../hooks/use_kibana';
import { buildLocalHarnessInstructions } from '../common/local_harness_instructions';
import type { LocalHarnessTask } from '../common/local_harness_instructions';

/**
 * Copies placeholder instructions for a local coding agent that does what a magic button's
 * drafted message asks, and says so in a toast.
 */
export const useCopyInstructions = () => {
  const { http, notifications } = useKibana().services;
  return useCallback(
    (message: string, topic?: LocalHarnessTask) => {
      // The base path alone is not a URL.
      const kibanaUrl = `${window.location.origin}${http?.basePath?.get?.() ?? ''}`;
      copyToClipboard(buildLocalHarnessInstructions({ task: message, kibanaUrl, topic }));
      notifications?.toasts?.addSuccess(
        i18n.translate('xpack.nightshift.agentAction.copied', {
          defaultMessage: 'Instructions copied',
        })
      );
    },
    [http, notifications]
  );
};

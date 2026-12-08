/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { useMemo } from 'react';
import type { CreateRuleData } from '@kbn/alerting-v2-schemas';
import { getSpaceIdFromPath } from '@kbn/core-spaces-common';
import { buildAlertRuleData } from '../../../../common/alert_templates';
import type { CreateAlertRuleInput } from '../../../../common/types/alerts';
import { useKibanaServices } from '../../../hooks/use_kibana_services';
import { toAlertRuleInput, type AlertRuleBuilderState } from './builder_state';

/** The template input and the rule the builder state generates, or `null` while it's invalid. */
export const useAlertRuleData = (
  state: AlertRuleBuilderState
): { input: CreateAlertRuleInput | null; rule: CreateRuleData | null } => {
  const { http } = useKibanaServices();
  const input = useMemo(() => toAlertRuleInput(state), [state]);
  const spaceId = useMemo(
    () => getSpaceIdFromPath(http.basePath.get(), http.basePath.serverBasePath).spaceId,
    [http.basePath]
  );
  const rule = useMemo(
    () =>
      input
        ? buildAlertRuleData(input, { spaceId, publicBaseUrl: http.basePath.publicBaseUrl })
        : null,
    [input, spaceId, http.basePath.publicBaseUrl]
  );
  return { input, rule };
};

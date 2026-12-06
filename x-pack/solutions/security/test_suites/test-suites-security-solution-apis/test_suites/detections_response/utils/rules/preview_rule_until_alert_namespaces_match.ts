/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import type { Client } from '@elastic/elasticsearch';
import type { RetryService } from '@kbn/ftr-common-functional-services';
import type { RuleCreateProps } from '@kbn/security-solution-plugin/common/api/detection_engine';
import { get, isEqual, sortBy, uniq } from 'lodash';
import type SuperTest from 'supertest';

import { getPreviewAlerts } from '../alerts/get_preview_alerts';
import { previewRule } from './preview_rule';

type PreviewAlerts = Awaited<ReturnType<typeof getPreviewAlerts>>;

/**
 * Previews a rule until its alerts come from exactly `expectedNamespaces`: a data stream namespace
 * setting write reaches other Kibana nodes only after their 10s uiSettings cache expires.
 */
export const previewRuleUntilAlertNamespacesMatch = async ({
  supertest,
  es,
  retry,
  rule,
  expectedNamespaces,
  size = 10,
}: {
  supertest: SuperTest.Agent;
  es: Client;
  retry: RetryService;
  rule: RuleCreateProps;
  expectedNamespaces: readonly string[];
  size?: number;
}): Promise<PreviewAlerts> => {
  const expected = sortBy(expectedNamespaces);
  let previewAlerts: PreviewAlerts = [];

  await retry.waitForWithTimeout(
    `preview alerts to come from namespaces [${expected.join(', ')}]`,
    30_000,
    async () => {
      const { previewId } = await previewRule({ supertest, rule });
      previewAlerts = await getPreviewAlerts({ es, previewId, size });
      const namespaces = sortBy(
        uniq(previewAlerts.map(({ _source }) => get(_source, ['data_stream', 'namespace'])))
      );
      return isEqual(namespaces, expected);
    }
  );

  return previewAlerts;
};

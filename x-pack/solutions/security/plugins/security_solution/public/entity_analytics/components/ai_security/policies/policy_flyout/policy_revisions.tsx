/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef, useState } from 'react';
import { EuiCallOut, EuiLoadingSpinner, EuiSelect, EuiSpacer, EuiTitle } from '@elastic/eui';
import { useQuery } from '@kbn/react-query';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { useKibana } from '../../../../../common/lib/kibana';
import { useSpaceId } from '../../../../../common/hooks/use_space_id';
import {
  getApprovedFromTags,
  type AiPolicyId,
} from '../../../../../../common/entity_analytics/ai_security/policies/policy_definitions';
import { AI_AGENTS_QUERY_KEYS } from '../../constants';
import { usePolicyRevision } from '../../hooks/use_policies';
import { readPolicyRevisions, type PolicyRule } from '../policies_api';
import * as i18n from '../translations';

const formatDate = (value?: string) => (value ? new Date(value).toLocaleString() : '-');

export const PolicyRevisions = ({
  policyId,
  initialRevision,
  rule,
  approved,
}: {
  policyId: AiPolicyId;
  initialRevision?: number;
  rule: PolicyRule;
  approved: readonly string[];
}) => {
  const { http } = useKibana().services;
  const spaceId = useSpaceId();
  const history = useQuery({
    queryKey: [AI_AGENTS_QUERY_KEYS.policyRevision, spaceId, policyId, 'history', rule.version],
    enabled: !!spaceId,
    queryFn: () => readPolicyRevisions(http, spaceId ?? 'default', policyId),
  });
  const [selected, setSelected] = useState(initialRevision);
  const displayed = selected ?? rule.version;
  const current = displayed === rule.version;
  const snapshot = usePolicyRevision(policyId, current ? undefined : displayed);
  const section = useRef<HTMLElement>(null);

  useEffect(() => {
    if (initialRevision !== undefined) section.current?.scrollIntoView?.({ block: 'start' });
  }, [initialRevision]);

  const dates = new Map<number, string | undefined>([
    [rule.version, rule.updated_at ?? rule.created_at],
  ]);
  history.data?.forEach(({ version, changedAt }) => dates.set(version, changedAt));
  if (!dates.has(displayed)) dates.set(displayed, snapshot.data?.updated_at);
  const options = [...dates.entries()]
    .sort(([a], [b]) => b - a)
    .map(([version, date]) => ({
      value: String(version),
      text: date ? i18n.REVISION_DATE(version, formatDate(date)) : i18n.REVISION(version),
    }));
  const values = current
    ? approved
    : snapshot.data && getApprovedFromTags(snapshot.data.metadata.tags);
  return (
    <section ref={section}>
      <EuiTitle size="xs">
        <h3>{i18n.REVISIONS_TITLE}</h3>
      </EuiTitle>
      <EuiSpacer size="s" />
      <EuiSelect
        aria-label={i18n.REVISIONS_TITLE}
        options={options}
        value={String(displayed)}
        onChange={(event) => setSelected(Number(event.target.value))}
        data-test-subj={`aiSecurityPolicyRevisions-${policyId}`}
      />
      {history.isLoading && <EuiLoadingSpinner size="m" />}
      {history.isError && <KbnDangerCallout announceOnMount title={i18n.REVISIONS_LOAD_ERROR} />}
      <EuiSpacer size="s" />
      {snapshot.isLoading && !current ? (
        <EuiLoadingSpinner size="m" />
      ) : (
        <EuiCallOut
          size="s"
          iconType="clock"
          announceOnMount
          title={
            values
              ? i18n.REVISION_VALUES_TITLE(
                  displayed,
                  values.join(', ') || i18n.NONE,
                  formatDate(dates.get(displayed) ?? snapshot.data?.updated_at)
                )
              : i18n.REVISION_VALUES_MISSING(displayed)
          }
          data-test-subj={`aiSecurityPolicyRevisionValues-${policyId}`}
        >
          {current && i18n.REVISION_IS_CURRENT}
        </EuiCallOut>
      )}
    </section>
  );
};

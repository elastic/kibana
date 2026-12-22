/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { memo, useMemo } from 'react';
import { EuiFlexGroup } from '@elastic/eui';
import { FormattedMessage } from '@kbn/i18n-react';
import { ExpandablePanel } from '../../../shared/components/expandable_panel';
import { InsightsSummaryRow } from '../../../document/main/components/insights_summary_row';
import { useAttackEntitiesCounts } from '../hooks/use_attack_entities_counts';
import { INSIGHTS_ENTITIES_TEST_ID } from '../constants/test_ids';

export interface EntitiesOverviewProps {
  /** Alert IDs belonging to the attack, used to query entity cardinality. */
  alertIds: string[];
  /** Callback to open the Entities tool flyout. */
  onShowEntities: () => void;
}

/**
 * Entities section for the attack flyout. Renders related users and hosts counts.
 */
export const EntitiesOverview: React.FC<EntitiesOverviewProps> = memo(
  ({ alertIds, onShowEntities }) => {
    const { relatedUsers, relatedHosts, loading } = useAttackEntitiesCounts(alertIds);

    const link = useMemo(
      () => ({
        callback: onShowEntities,
        tooltip: (
          <FormattedMessage
            id="xpack.securitySolution.flyoutV2.attack.overview.insights.entitiesLinkTooltip"
            defaultMessage="Show related entities"
          />
        ),
        text: (
          <FormattedMessage
            id="xpack.securitySolution.flyoutV2.attack.overview.insights.showEntitiesLink"
            defaultMessage="Show entities"
          />
        ),
      }),
      [onShowEntities]
    );

    return (
      <ExpandablePanel
        data-test-subj={INSIGHTS_ENTITIES_TEST_ID}
        header={{
          title: (
            <FormattedMessage
              id="xpack.securitySolution.flyoutV2.attack.overview.insights.entitiesTitle"
              defaultMessage="Entities"
            />
          ),
          link,
        }}
      >
        <EuiFlexGroup direction="column" gutterSize="s" responsive={false}>
          <InsightsSummaryRow
            loading={loading}
            text={
              <FormattedMessage
                id="xpack.securitySolution.flyoutV2.attack.overview.insights.relatedUsers"
                defaultMessage="Related users"
              />
            }
            value={relatedUsers}
            onShowDetails={onShowEntities}
            data-test-subj={`${INSIGHTS_ENTITIES_TEST_ID}RelatedUsers`}
          />
          <InsightsSummaryRow
            loading={loading}
            text={
              <FormattedMessage
                id="xpack.securitySolution.flyoutV2.attack.overview.insights.relatedHosts"
                defaultMessage="Related hosts"
              />
            }
            value={relatedHosts}
            onShowDetails={onShowEntities}
            data-test-subj={`${INSIGHTS_ENTITIES_TEST_ID}RelatedHosts`}
          />
        </EuiFlexGroup>
      </ExpandablePanel>
    );
  }
);

EntitiesOverview.displayName = 'EntitiesOverview';

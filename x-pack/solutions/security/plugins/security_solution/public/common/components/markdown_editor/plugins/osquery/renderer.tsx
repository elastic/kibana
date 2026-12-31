/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

// receives the configuration from the parser and renders
import React, { useCallback, useContext, useMemo, useState } from 'react';
import { css } from '@emotion/react';
import { castArray, reduce } from 'lodash';
import { i18n } from '@kbn/i18n';
import { EuiButton, EuiToolTip } from '@elastic/eui';
import { getFieldValue } from '@kbn/discover-utils';
import type { EcsSecurityExtension as Ecs } from '@kbn/securitysolution-ecs';
import type { SearchHit } from '@elastic/elasticsearch/lib/api/types';
import type { EventHit } from '@kbn/securitysolution-timeline-search-strategy';
import { getTimelineFieldsDataFromHit } from '../../../../../../common/utils/get_timeline_fields_data_from_hit';
import { useUpsellingMessage } from '../../../../hooks/use_upselling';
import { expandDottedObject } from '../../../../../../common/utils/expand_dotted';
import { AlertDataContext } from '../../../../../flyout_v2/document/tools/investigation_guide/components/investigation_guide_view';
import { useKibana } from '../../../../lib/kibana';
import { OsqueryFlyout } from '../../../../../detections/components/osquery/osquery_flyout';
import { getThirdPartyAgentTypeFromEventModules } from '../../../../lib/endpoint/utils/get_third_party_agent_type_from_event_modules';

const THIRD_PARTY_AGENT_TOOLTIP = i18n.translate(
  'xpack.securitySolution.markdown.osquery.thirdPartyAgentTooltip',
  {
    defaultMessage: 'Osquery is not available for third-party integrations',
  }
);

const OsqueryButtonIcon: React.FC = () => {
  const { osquery } = useKibana().services;
  const Icon = osquery?.OsqueryIcon;
  return Icon ? <Icon size="m" /> : null;
};

export const OsqueryRenderer = ({
  configuration,
}: {
  configuration: {
    label?: string;
    query: string;
    ecs_mapping: { [key: string]: {} };
    test: [];
  };
}) => {
  const [showFlyout, setShowFlyout] = useState(false);
  const hit = useContext(AlertDataContext);
  const agentId = useMemo(() => getFieldValue(hit, 'agent.id') as string | undefined, [hit]);
  const alertId = useMemo(() => hit.raw._id, [hit]);
  // Third-party EDR alerts carry the ingesting Elastic Agent's id, not the alerted host's
  const isThirdPartyAgent = useMemo(() => {
    const eventModules = hit.flattened['event.module'];
    return (
      eventModules != null &&
      getThirdPartyAgentTypeFromEventModules(castArray(eventModules).map(String)) !== undefined
    );
  }, [hit]);
  // This is a duplication of the code happening in the `timelineSearchStrategy`
  // We're doing this here to avoid having to refactor the `OsqueryFlyout` to receive the data in a different format.
  // The approach is to recreate the array similar to the one returned within the `timelineSearchStrategy` and that we often call in the call `dataFormattedForFieldBrowser`;
  // We should eventually refactor the `OsqueryFlyout` to accept the raw hit.
  const data = getTimelineFieldsDataFromHit(hit.raw as SearchHit<EventHit>);

  const handleOpen = useCallback(() => setShowFlyout(true), [setShowFlyout]);

  const handleClose = useCallback(() => setShowFlyout(false), [setShowFlyout]);

  const interactionsUpsellingMessage = useUpsellingMessage('investigation_guide_interactions');

  const ecsData = useMemo(() => {
    const fieldsMap: Record<string, string> = reduce(
      data,
      (acc, eventDetailItem) => ({
        ...acc,
        [eventDetailItem.field]: eventDetailItem?.values?.[0],
      }),
      {}
    );
    return expandDottedObject(fieldsMap) as Ecs;
  }, [data]);

  return (
    <>
      <EuiToolTip
        content={
          interactionsUpsellingMessage ??
          (isThirdPartyAgent ? THIRD_PARTY_AGENT_TOOLTIP : undefined)
        }
      >
        <EuiButton
          iconType={OsqueryButtonIcon}
          onClick={handleOpen}
          disabled={!!interactionsUpsellingMessage || isThirdPartyAgent}
          css={css`
            > span > img {
              margin-block-end: 0;
            }
          `}
        >
          {configuration.label ??
            i18n.translate('xpack.securitySolution.markdown.osquery.runOsqueryButtonLabel', {
              defaultMessage: 'Run Osquery',
            })}
        </EuiButton>
      </EuiToolTip>
      {showFlyout && (
        <OsqueryFlyout
          defaultValues={{
            ...(alertId ? { alertIds: [alertId] } : {}),
            query: configuration.query,
            ecs_mapping: configuration.ecs_mapping,
            queryField: false,
          }}
          agentId={agentId}
          onClose={handleClose}
          ecsData={ecsData}
        />
      )}
    </>
  );
};

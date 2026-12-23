/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useState } from 'react';
import {
  EuiButtonEmpty,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { getEbtProps } from '@kbn/ebt-click';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import type { SignificantEventResponse } from '@kbn/significant-events-schema';
import { NIGHTSHIFT_EBT_ACTIONS, NIGHTSHIFT_EBT_ELEMENTS } from '../../../common/ebt_constants';
import { getFormattedError } from '../../../common/errors';
import { SeverityBadge } from '../../../components/ui/severity_badge';
import { useSourcesById } from '../../../data/sources/use_sources_by_id';
import { useFormatTimestamp } from '../../../hooks/use_format_timestamp';
import { useKibana } from '../../../hooks/use_kibana';
import { INVESTIGATE_LABEL, VIEW_INVESTIGATION_LABEL } from '../../detection/events/translations';
import { getInvestigationState } from '../../../data/significant_events/investigation_state';
import { formatRelativeTime, summarizeSources } from './significant_event_fields';
import { useHomepageSignificantEvents } from './use_homepage_significant_events';

/** The flyout is the heaviest part of an event, so it loads when one opens. */
const LazyEventFlyout = React.lazy(async () => {
  const { EventFlyout } =
    await import('../../../components/entities/significant_event/event_flyout');
  return { default: EventFlyout };
});

const TITLE = i18n.translate('xpack.nightshift.homepageV2.significantEvents.title', {
  defaultMessage: 'Significant events',
});

const DESCRIPTION = i18n.translate('xpack.nightshift.homepageV2.significantEvents.description', {
  defaultMessage: 'The latest problems detection found that still need attention.',
});

const VIEW_ALL_LABEL = i18n.translate('xpack.nightshift.homepageV2.significantEvents.viewAll', {
  defaultMessage: 'View all',
});

const LOAD_ERROR_TITLE = i18n.translate('xpack.nightshift.homepageV2.significantEvents.loadError', {
  defaultMessage: 'Could not load significant events',
});

const RETRY_LABEL = i18n.translate('xpack.nightshift.homepageV2.significantEvents.retry', {
  defaultMessage: 'Try again',
});

const EMPTY_TITLE = i18n.translate('xpack.nightshift.homepageV2.significantEvents.emptyTitle', {
  defaultMessage: 'No open significant events',
});

const EMPTY_BODY = i18n.translate('xpack.nightshift.homepageV2.significantEvents.emptyBody', {
  defaultMessage: 'When detection finds a problem worth your attention, it shows up here.',
});

const eventAriaLabel = (title: string) =>
  i18n.translate('xpack.nightshift.homepageV2.significantEvents.openEventAriaLabel', {
    defaultMessage: 'Open significant event {title}',
    values: { title },
  });

interface EventRowProps {
  event: SignificantEventResponse;
  sourceTitles: string[];
  onOpen: (event: SignificantEventResponse) => void;
}

const EventRow = ({ event, sourceTitles, onOpen }: EventRowProps) => {
  const formatTimestamp = useFormatTimestamp();
  const state = getInvestigationState(event);
  const hasInvestigation = state === 'in_progress' || state === 'completed';
  const updatedAt = event['@timestamp'];
  const sources = summarizeSources(sourceTitles);

  return (
    <EuiPanel hasBorder paddingSize="s" data-test-subj="nightshiftHomepageV2SignificantEvent">
      <EuiFlexGroup alignItems="center" gutterSize="m" responsive={false}>
        <EuiFlexItem grow={false} css={{ minWidth: 80 }}>
          <SeverityBadge severity={event.severity} textSize="s" />
        </EuiFlexItem>
        <EuiFlexItem css={{ minWidth: 0 }}>
          <EuiText size="s" className="eui-textTruncate">
            <EuiLink
              onClick={() => onOpen(event)}
              title={event.title}
              aria-label={eventAriaLabel(event.title)}
              data-test-subj="nightshiftHomepageV2SignificantEventTitle"
            >
              <strong>{event.title}</strong>
            </EuiLink>
          </EuiText>
          <EuiText
            size="xs"
            color="subdued"
            className="eui-textTruncate"
            data-test-subj="nightshiftHomepageV2SignificantEventMeta"
          >
            <span title={formatTimestamp(updatedAt)}>{formatRelativeTime(updatedAt)}</span>
            {sources ? ` · ${sources}` : ''}
          </EuiText>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            iconType={hasInvestigation ? 'eye' : 'productAgent'}
            onClick={() => onOpen(event)}
            data-test-subj="nightshiftHomepageV2SignificantEventInvestigate"
            {...getEbtProps({
              action: NIGHTSHIFT_EBT_ACTIONS.VIEW_SIGNIFICANT_EVENT,
              element: NIGHTSHIFT_EBT_ELEMENTS.SIGNIFICANT_EVENTS_LIST,
            })}
          >
            {hasInvestigation ? VIEW_INVESTIGATION_LABEL : INVESTIGATE_LABEL}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
    </EuiPanel>
  );
};

/** The newest significant events that still need action, each one click from its investigation. */
export function SignificantEventsSection(): React.ReactElement {
  const { application } = useKibana().services;
  const eventsUrl = application.getUrlForApp(NIGHTSHIFT_APP_ID, { path: '/detections/events' });
  const { data, isLoading, error, refetch } = useHomepageSignificantEvents();
  const { getSourceTitle } = useSourcesById();
  const [openEventId, setOpenEventId] = useState<string>();
  const events = data?.hits ?? [];
  // Read from the list, so the flyout follows the event while its investigation runs.
  const openEvent = openEventId ? events.find(({ event_id: id }) => id === openEventId) : undefined;

  const renderBody = () => {
    if (isLoading) {
      return (
        <EuiFlexGroup justifyContent="center">
          <EuiLoadingSpinner
            size="l"
            data-test-subj="nightshiftHomepageV2SignificantEventsLoading"
          />
        </EuiFlexGroup>
      );
    }
    if (error) {
      return (
        <KbnDangerCallout
          announceOnMount
          title={LOAD_ERROR_TITLE}
          text={getFormattedError(error).message}
          size="s"
          data-test-subj="nightshiftHomepageV2SignificantEventsError"
          actionProps={{
            primary: {
              children: RETRY_LABEL,
              iconType: 'refresh',
              onClick: () => void refetch(),
              'data-test-subj': 'nightshiftHomepageV2SignificantEventsRetry',
            },
          }}
        />
      );
    }
    if (!events.length) {
      return (
        <EuiEmptyPrompt
          iconType="check"
          titleSize="xs"
          title={<h3>{EMPTY_TITLE}</h3>}
          body={<p>{EMPTY_BODY}</p>}
          data-test-subj="nightshiftHomepageV2SignificantEventsEmpty"
        />
      );
    }
    return (
      <EuiFlexGroup direction="column" gutterSize="s">
        {events.map((event) => (
          <EuiFlexItem key={event.event_id}>
            <EventRow
              event={event}
              sourceTitles={(event.source_ids ?? []).map(getSourceTitle)}
              onOpen={({ event_id: id }) => setOpenEventId(id)}
            />
          </EuiFlexItem>
        ))}
      </EuiFlexGroup>
    );
  };

  return (
    <section data-test-subj="nightshiftHomepageV2SignificantEvents">
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem>
          <EuiTitle size="s">
            <h2>{TITLE}</h2>
          </EuiTitle>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty
            size="s"
            href={eventsUrl}
            data-test-subj="nightshiftHomepageV2SignificantEventsViewAll"
          >
            {VIEW_ALL_LABEL}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiText size="s" color="subdued">
        <p>{DESCRIPTION}</p>
      </EuiText>
      <EuiSpacer size="m" />
      {renderBody()}
      {openEvent && (
        <Suspense fallback={null}>
          <LazyEventFlyout event={openEvent} onClose={() => setOpenEventId(undefined)} />
        </Suspense>
      )}
    </section>
  );
}

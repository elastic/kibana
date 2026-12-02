/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiAccordion,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiTextColor,
  useEuiTheme,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { TRAIL_NODE_UNAVAILABLE_REASONS } from '@kbn/alertzero-common';
import type { TrailInvestigationEvent, TrailNode } from '@kbn/alertzero-common';
import { getGraphUnavailableReason, joinGraphLabels, labelOrRaw } from '../translations';
import {
  INVESTIGATION_ENTITIES_LABEL,
  INVESTIGATION_EVENT_KIND_LABELS,
  INVESTIGATION_OPEN_IN_CHAT,
  INVESTIGATION_SUMMARY_LABEL,
  getInvestigationActivityTitle,
  getInvestigationAttachmentTypeLabel,
  getInvestigationEarlierLabel,
  getInvestigationEntityLabel,
  getInvestigationEventCountLabel,
  getInvestigationToolsLabel,
  getInvestigationUpdatedLabel,
} from './investigation_translations';
import { useFormatDateTime } from './use_format_date_time';

type InvestigationDetails = Extract<TrailNode, { type: 'investigation' }>['details'];

interface InvestigationFactsProps {
  details: InvestigationDetails;
  /** Shows the list of events (collapsed); the Summary shows only how many there are. */
  showActivity?: boolean;
  /** The link to the conversation, built by the caller with the application's URL helpers. */
  chatHref?: string;
}

// Everything below is text from a conversation, and some of it was written by a model or by a user:
// it is only ever rendered as text nodes (never markdown, HTML or a link), and a value of another
// shape is read as absent.

const isCount = (value: number | undefined): value is number =>
  typeof value === 'number' && Number.isFinite(value);

const isText = (value: string | undefined): value is string =>
  typeof value === 'string' && value !== '';

const asList = <T,>(value: T[] | undefined): T[] => (Array.isArray(value) ? value : []);

const isDate = (value: string | undefined): value is string =>
  isText(value) && !Number.isNaN(Date.parse(value));

/** An entity as its name, else its id, with its type when it has one; absent when it has neither. */
const getEntityLine = (
  entity: { id: string; name?: string; type?: string } | null
): string | undefined => {
  const label = isText(entity?.name) ? entity?.name : entity?.id;
  if (!isText(label)) return undefined;
  return isText(entity?.type) ? getInvestigationEntityLabel(label, entity?.type) : label;
};

/** The lines of one section sit close together; the sections are spaced apart by their parent. */
const SECTION_STYLE = css`
  display: flex;
  flex-direction: column;
  gap: 2px;
`;

const PlainList: React.FC<{ testSubj: string; children: React.ReactNode }> = ({
  testSubj,
  children,
}) => (
  <ul
    data-test-subj={testSubj}
    css={css`
      margin: 0;
      padding: 0;
      list-style: none;
      overflow-wrap: anywhere;
    `}
  >
    {children}
  </ul>
);

const EventRow: React.FC<{ event: TrailInvestigationEvent }> = ({
  event: { id, kind, time, author, text, tools, attachmentType },
}) => {
  const { euiTheme } = useEuiTheme();
  const formatDateTime = useFormatDateTime();
  const toolNames = asList(tools).filter(isText);

  return (
    <li
      data-test-subj={`investigationFactsEvent-${id}`}
      css={css`
        padding: ${euiTheme.size.s} 0;
        border-top: ${euiTheme.border.thin};
        overflow-wrap: anywhere;
      `}
    >
      <EuiFlexGroup gutterSize="xs" wrap responsive={false}>
        <EuiFlexItem grow={false}>
          <strong data-test-subj="investigationFactsEventKind">
            {labelOrRaw(INVESTIGATION_EVENT_KIND_LABELS, kind)}
          </strong>
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiTextColor color="subdued">
            <span data-test-subj="investigationFactsEventTime">{formatDateTime(time)}</span>
          </EuiTextColor>
        </EuiFlexItem>
        {isText(author) ? (
          <EuiFlexItem grow={false}>
            <EuiTextColor color="subdued">
              <span data-test-subj="investigationFactsEventAuthor">{author}</span>
            </EuiTextColor>
          </EuiFlexItem>
        ) : null}
      </EuiFlexGroup>
      {isText(text) ? <div data-test-subj="investigationFactsEventText">{text}</div> : null}
      {toolNames.length > 0 ? (
        <EuiTextColor color="subdued">
          <div data-test-subj="investigationFactsEventTools">
            {getInvestigationToolsLabel(joinGraphLabels(toolNames))}
          </div>
        </EuiTextColor>
      ) : null}
      {isText(attachmentType) ? (
        <EuiTextColor color="subdued">
          <div data-test-subj="investigationFactsEventAttachmentType">
            {getInvestigationAttachmentTypeLabel(attachmentType)}
          </div>
        </EuiTextColor>
      ) : null}
    </li>
  );
};

/** The events, collapsed; the list mounts on the first opening. */
const Activity: React.FC<{ eventCount: number; events: TrailInvestigationEvent[] }> = ({
  eventCount,
  events,
}) => {
  const accordionId = useGeneratedHtmlId({ prefix: 'investigationFactsActivity' });
  const [hasOpened, setHasOpened] = useState(false);
  const earlier = eventCount - events.length;

  return (
    <EuiAccordion
      id={accordionId}
      buttonContent={getInvestigationActivityTitle(eventCount)}
      initialIsOpen={false}
      onToggle={(isOpen) => {
        if (isOpen) setHasOpened(true);
      }}
      paddingSize="s"
      data-test-subj="investigationFactsActivity"
    >
      {hasOpened ? (
        <>
          {earlier > 0 ? (
            <EuiTextColor color="subdued">
              <div data-test-subj="investigationFactsEarlier">
                {getInvestigationEarlierLabel(earlier)}
              </div>
            </EuiTextColor>
          ) : null}
          <PlainList testSubj="investigationFactsEvents">
            {events.map((event, index) => (
              <EventRow key={`${event.id}-${index}`} event={event} />
            ))}
          </PlainList>
        </>
      ) : null}
    </EuiAccordion>
  );
};

/**
 * What the conversation of an Investigation recorded, as plain text: the stored summary under its fixed
 * label, the affected entities, the activity, why the rest could not be read, and a link to the chat. A
 * piece the node does not have renders nothing. It reads the node only, so the Summary and the graph
 * panel share it.
 */
export const InvestigationFacts: React.FC<InvestigationFactsProps> = ({
  details,
  showActivity = false,
  chatHref,
}) => {
  const { euiTheme } = useEuiTheme();
  const { summary, updatedAt, detailsUnavailableReason } = details;
  const formatDateTime = useFormatDateTime();
  const entities = asList(details.entities)
    .map(getEntityLine)
    .filter((line): line is string => line !== undefined);
  const recordedEventCount = details.activity?.eventCount;
  const eventCount = isCount(recordedEventCount) ? recordedEventCount : 0;
  const events = asList(details.activity?.events);
  const hasActivity = eventCount > 0;
  const isNeutralReason =
    detailsUnavailableReason === TRAIL_NODE_UNAVAILABLE_REASONS.investigationDetailsNotLoaded;

  return (
    <EuiText
      size="xs"
      data-test-subj="investigationFacts"
      css={css`
        display: flex;
        flex-direction: column;
        gap: ${euiTheme.size.m};

        /* The sections are spaced by the gap above, not by the margins of EuiText. */
        p {
          margin: 0;
        }
      `}
    >
      {isText(summary) ? (
        <div data-test-subj="investigationFactsSummary" css={SECTION_STYLE}>
          <EuiTextColor color="subdued">
            <div data-test-subj="investigationFactsSummaryLabel">{INVESTIGATION_SUMMARY_LABEL}</div>
          </EuiTextColor>
          <p
            data-test-subj="investigationFactsSummaryText"
            css={css`
              overflow-wrap: anywhere;
            `}
          >
            {summary}
          </p>
          {isDate(updatedAt) ? (
            <EuiTextColor color="subdued">
              <div data-test-subj="investigationFactsUpdatedAt">
                {getInvestigationUpdatedLabel(formatDateTime(updatedAt))}
              </div>
            </EuiTextColor>
          ) : null}
        </div>
      ) : null}

      {entities.length > 0 ? (
        <div data-test-subj="investigationFactsEntitiesSection" css={SECTION_STYLE}>
          <strong>{INVESTIGATION_ENTITIES_LABEL}</strong>
          <PlainList testSubj="investigationFactsEntities">
            {entities.map((entity, index) => (
              <li key={`${entity}-${index}`}>{entity}</li>
            ))}
          </PlainList>
        </div>
      ) : null}

      {hasActivity && showActivity ? <Activity eventCount={eventCount} events={events} /> : null}
      {hasActivity && !showActivity ? (
        <p data-test-subj="investigationFactsEventCount">
          {getInvestigationEventCountLabel(eventCount)}
        </p>
      ) : null}

      {detailsUnavailableReason ? (
        <EuiFlexGroup
          gutterSize="xs"
          alignItems="center"
          responsive={false}
          data-test-subj="investigationFactsUnavailable"
        >
          {isNeutralReason ? null : (
            <EuiFlexItem grow={false}>
              <EuiIcon
                type="warning"
                color="warning"
                size="s"
                aria-hidden="true"
                data-test-subj="investigationFactsUnavailableWarning"
              />
            </EuiFlexItem>
          )}
          <EuiFlexItem>
            <EuiTextColor color="subdued">
              {getGraphUnavailableReason(detailsUnavailableReason)}
            </EuiTextColor>
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : null}

      {chatHref ? (
        <p>
          <EuiLink href={chatHref} target="_blank" data-test-subj="investigationFactsChatLink">
            {INVESTIGATION_OPEN_IN_CHAT}
          </EuiLink>
        </p>
      ) : null}
    </EuiText>
  );
};

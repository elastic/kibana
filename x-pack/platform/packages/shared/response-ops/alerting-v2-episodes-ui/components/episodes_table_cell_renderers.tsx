/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Suspense, useState } from 'react';
import { css } from '@emotion/react';
import {
  EuiBadge,
  EuiButtonEmpty,
  EuiCode,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiPopover,
  EuiSkeletonText,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';

import { FormattedMessage } from '@kbn/i18n-react';
import { ConnectorIconsMap } from '@kbn/connector-specs/icons';
import { getRouterLinkProps } from '@kbn/router-utils';
import type { CustomCellRenderer } from '@kbn/unified-data-table';
import { ROWS_HEIGHT_OPTIONS } from '@kbn/unified-data-table';
import type { DataView } from '@kbn/data-views-plugin/common';
import type { FindRulesResponse } from '@kbn/alerting-v2-schemas';
import { getBreachEsqlQuery } from '@kbn/alerting-v2-schemas';
import type { AlertEpisodeStatus } from '@kbn/alerting-v2-schemas';
import { DURATION_LOWER_BOUND_FIELD } from '@kbn/alerting-v2-common-queries';
import { parseEpisodeDataJson } from '@kbn/alerting-v2-utils';
import type { SnoozeCondition, SnoozeConditionOperator } from '@kbn/response-ops-alerts-apis/types';
import type { EpisodeActionState, EpisodeStatusGroupAction } from '../types/action';
import { isNativeV2Rule, isSourceEpisode, type AlertEpisode } from '../queries/episodes_query';
import { AlertingEpisodeGroupingTags } from './grouping/alerting_episode_grouping_tags';
import { AlertEpisodeStatusBadges } from './status/status_badges';
import { TagBadges } from './actions/tags';
import { AlertEpisodeSeverityBadge } from './severity/episode_severity_badge';
import type { EpisodeSeverity } from './severity/severity_utils';
import { EMPTY_VALUE } from '../constants';
import { getConnectorSource, useEpisodeSource } from '../source_labels';
import * as i18n from './translations';

type Rule = FindRulesResponse['items'][number];
type CellRendererProps = Parameters<CustomCellRenderer[string]>[0];

/** Characters of the rule id shown when a rule has no name to display. */
const SHORT_RULE_ID_LENGTH = 7;

const getEpisodeGroupingFromRow = (
  row: CellRendererProps['row'],
  ruleGroupingFields: readonly string[] = []
): { groupingFields: readonly string[]; groupingData: Record<string, unknown> } => {
  const episode = row.flattened as unknown as AlertEpisode;

  if (isSourceEpisode(episode)) {
    const sourceGrouping = episode.source_grouping ?? {};
    return {
      groupingFields: Object.keys(sourceGrouping),
      groupingData: sourceGrouping,
    };
  }

  return {
    groupingFields: ruleGroupingFields,
    groupingData: parseEpisodeDataJson(episode.episode_data),
  };
};

/** The connector an alert came from: its icon, when one exists, followed by its name. */
const EpisodeConnectorSource = ({ source }: { source: string }) => {
  const IconComponent = ConnectorIconsMap.get(`.${source}`);

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      {IconComponent && (
        <EuiFlexItem grow={false}>
          <Suspense fallback={null}>
            <EuiIcon
              type={IconComponent}
              size="m"
              aria-hidden={true}
              data-test-subj="episodeConnectorSourceIcon"
            />
          </Suspense>
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <span data-test-subj="episodeConnectorSourceName">{source}</span>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

/**
 * Where an episode came from: the connector for alerts ingested from an external source,
 * otherwise the alerting system (Classic or Universal).
 */
export const EpisodeSourceCell = ({ row }: CellRendererProps) => {
  const { label, icon } = useEpisodeSource(row.flattened.source_id as string | undefined);
  const connectorSource = getConnectorSource((row.flattened as unknown as AlertEpisode).source);

  if (connectorSource) {
    return <EpisodeConnectorSource source={connectorSource} />;
  }

  return (
    <EuiFlexGroup gutterSize="xs" alignItems="center" responsive={false}>
      {icon && (
        <EuiFlexItem grow={false}>
          <EuiIcon type={icon} size="m" data-test-subj="episodeSourceIcon" aria-hidden={true} />
        </EuiFlexItem>
      )}
      <EuiFlexItem grow={false}>
        <span data-test-subj="episodeSourceCell">{label}</span>
      </EuiFlexItem>
    </EuiFlexGroup>
  );
};

export const EpisodeStatusCell = ({ row, columnId }: CellRendererProps) => {
  const status = row.flattened[columnId] as AlertEpisodeStatus;
  const isFlapping = row.flattened.is_flapping === true;

  const episodeAction: EpisodeActionState = {
    episodeId: row.flattened['episode.id'] as string,
    ruleId: row.flattened['rule.id'] as string | null,
    groupHash: row.flattened.group_hash as string | null,
    lastAckAction: (row.flattened.last_ack_action as string | undefined) ?? null,
    lastAssigneeUid: (row.flattened.last_assignee_uid as string | undefined) ?? null,
    lastAckActor: (row.flattened.last_ack_actor as string | undefined) ?? null,
    lastDeactivateAction: null,
    lastDeactivateActor: null,
  };

  const groupAction: EpisodeStatusGroupAction = {
    lastSnoozeAction: (row.flattened.last_snooze_action as string | undefined) ?? null,
    snoozedUntil: (row.flattened.snoozed_until as string | undefined) ?? null,
    snoozeConditions: row.flattened.snooze_conditions as SnoozeCondition[] | undefined,
    snoozeConditionOperator: row.flattened.snooze_condition_operator as
      | SnoozeConditionOperator
      | undefined,
    isMuted: row.flattened.is_muted as boolean | undefined,
  };

  return (
    <AlertEpisodeStatusBadges
      status={status}
      episodeAction={episodeAction}
      groupAction={groupAction}
      isFlapping={isFlapping}
    />
  );
};

/**
 * Renders the episode duration, marked as a lower bound when the query did not
 * see the episode start because it predates the selected time range.
 */
export const EpisodeDurationCell = ({ row, columnId, dataView }: CellRendererProps) => {
  const duration = row.flattened[columnId] as number | null | undefined;
  if (duration == null) {
    return <>{EMPTY_VALUE}</>;
  }
  const field = dataView.getFieldByName(columnId);
  const formatted = field
    ? dataView.getFormatterForField(field).convertToText(duration)
    : `${duration}`;
  if (!row.flattened[DURATION_LOWER_BOUND_FIELD]) {
    return <>{formatted}</>;
  }
  return (
    <EuiToolTip content={i18n.DURATION_LOWER_BOUND_TOOLTIP}>
      <span tabIndex={0} data-test-subj="episodeDurationLowerBound">
        {i18n.getDurationLowerBoundLabel(formatted)}
      </span>
    </EuiToolTip>
  );
};

export const EpisodeTagsCell = ({ row }: CellRendererProps) => {
  const tags = (row.flattened.last_tags as string[] | undefined) ?? [];

  return <TagBadges tags={tags} data-test-subj="episodeTagsCell" />;
};

export interface EpisodeRuleTagsCellProps extends CellRendererProps {
  rulesCache: Record<string, Rule>;
  isLoadingRules: boolean;
}

export const EpisodeRuleTagsCell = ({
  row,
  rulesCache,
  isLoadingRules,
}: EpisodeRuleTagsCellProps) => {
  const ruleId = row.flattened['rule.id'] as string | undefined;
  const rule = ruleId ? rulesCache[ruleId] : undefined;

  if (isLoadingRules && ruleId && !rule) {
    return <EuiSkeletonText lines={1} />;
  }

  return <TagBadges tags={rule?.metadata.tags ?? []} data-test-subj="episodeRuleTagsCell" />;
};

type LinkProps = ReturnType<typeof getRouterLinkProps>;

const UniversalAlertingMaintenanceWindowInfo = ({ linkProps }: { linkProps?: LinkProps }) => {
  const { euiTheme } = useEuiTheme();
  const [isOpen, setIsOpen] = useState(false);

  return (
    <EuiPopover
      isOpen={isOpen}
      closePopover={() => setIsOpen(false)}
      anchorPosition="downLeft"
      panelPaddingSize="s"
      aria-label={i18n.MAINTENANCE_WINDOW_INFO_BUTTON_LABEL}
      panelProps={{ 'data-test-subj': 'episodeSuppressedCellInfoPopover' }}
      button={
        <EuiToolTip content={i18n.MAINTENANCE_WINDOW_INFO_BUTTON_LABEL} disableScreenReaderOutput>
          <EuiButtonEmpty
            size="xs"
            flush="both"
            color="text"
            aria-label={i18n.MAINTENANCE_WINDOW_INFO_BUTTON_LABEL}
            onClick={() => setIsOpen((open) => !open)}
            data-test-subj="episodeSuppressedCellInfoButton"
          >
            {EMPTY_VALUE}
          </EuiButtonEmpty>
        </EuiToolTip>
      }
    >
      <EuiText
        size="s"
        css={css`
          max-inline-size: ${euiTheme.base * 20}px;
        `}
      >
        <p>
          {linkProps ? (
            <FormattedMessage
              id="xpack.alertingV2EpisodesUi.suppressedCell.universalAlertingMaintenanceWindowWithLinkDescription"
              defaultMessage="Universal Alerting applies maintenance windows when it sends notifications. To see which windows were active, go to <link>Maintenance Windows</link>."
              values={{
                link: (chunks) => (
                  <EuiLink
                    {...linkProps}
                    data-test-subj="episodeSuppressedCellMaintenanceWindowsLink"
                  >
                    {chunks}
                  </EuiLink>
                ),
              }}
            />
          ) : (
            i18n.UNIVERSAL_ALERTING_MAINTENANCE_WINDOW_DESCRIPTION
          )}
        </p>
      </EuiText>
    </EuiPopover>
  );
};

export interface EpisodeSuppressedCellProps extends CellRendererProps {
  /** Link to the Maintenance Windows page. Omit when the user can't open it. */
  maintenanceWindowsLinkProps?: LinkProps;
}

export const EpisodeSuppressedCell = ({
  row,
  maintenanceWindowsLinkProps,
}: EpisodeSuppressedCellProps) => {
  const ids = row.flattened.maintenance_window_ids;

  if (Array.isArray(ids) && ids.length > 0) {
    return (
      <EuiToolTip content={i18n.SUPPRESSED_BY_MAINTENANCE_WINDOW_TOOLTIP}>
        <EuiBadge color="hollow" tabIndex={0} data-test-subj="episodeSuppressedCell">
          {i18n.SUPPRESSED_BY_MAINTENANCE_WINDOW}
        </EuiBadge>
      </EuiToolTip>
    );
  }

  if (isSourceEpisode(row.flattened as unknown as AlertEpisode)) {
    return <>{EMPTY_VALUE}</>;
  }

  // Universal Alerting rows never carry maintenance window ids, so an empty value doesn't
  // mean that no window applied.
  return <UniversalAlertingMaintenanceWindowInfo linkProps={maintenanceWindowsLinkProps} />;
};

/**
 * Renders the reason (the source alert's, or the text rendered from the rule's reason template)
 * as inline text so the grid's line clamp truncates it; the full value is reachable through the
 * cell popover, the row height setting and the flyout. `dir="auto"` lets a reason that starts in a
 * right-to-left script, or mixes it with Latin text, render in its own direction.
 */
export const EpisodeReasonCell = ({ row }: CellRendererProps) => {
  const reason = row.flattened.reason;

  if (typeof reason !== 'string' || reason.length === 0) {
    return <>{EMPTY_VALUE}</>;
  }

  return (
    <span data-test-subj="episodeReasonCell" dir="auto">
      {reason}
    </span>
  );
};

export const EpisodeSeverityCell = ({ row }: CellRendererProps) => {
  const severity = row.flattened.severity as EpisodeSeverity | undefined | null;

  return <AlertEpisodeSeverityBadge severity={severity} />;
};

export interface EpisodeRuleCellProps extends CellRendererProps {
  rulesCache: Record<string, Rule>;
  isLoadingRules: boolean;
  rowHeight: number;
  /** Builds the href of the rule details page for a rule id. Omit when there is no details route. */
  getRuleDetailsHref: (ruleId: string, isSourceRule?: boolean) => string | undefined;
  /**
   * Called when the rule name is clicked, for hosts that show the rule somewhere on the page
   * instead of navigating to it. Modified and non-left clicks still follow the link.
   */
  onRuleNameClick?: (ruleId: string, sourceRuleInfo?: { category?: string }) => void;
  /** Source data views keyed by rule id, used to format grouping values via `fieldFormats`. */
  sourceDataViewsByRule?: Map<string, DataView>;
}

/**
 * Rule name, grouping values and breach query of an episode.
 *
 * Everything is laid out as inline content on purpose. For `lineCount` row heights the data grid
 * clamps the cell wrapper to a number of lines with `-webkit-line-clamp`, which only counts line
 * boxes: block children (a flex column, for instance) fall outside the clamp and get sliced
 * mid-line instead. Inline flow also gives us the priority we want for free, since the clamp cuts
 * from the end: the name and the grouping values keep the lines they need and the query fills
 * whatever is left.
 */
export const EpisodeRuleCell = ({
  row,
  columnId,
  rulesCache,
  isLoadingRules,
  rowHeight,
  getRuleDetailsHref,
  onRuleNameClick,
  sourceDataViewsByRule,
}: EpisodeRuleCellProps) => {
  const { euiTheme } = useEuiTheme();

  const ruleId = row.flattened[columnId] as string | undefined;
  const rule = ruleId ? rulesCache[ruleId] : undefined;

  const nameCss = css`
    font-weight: ${euiTheme.font.weight.semiBold};
  `;

  if (isLoadingRules && !rule) {
    return <EuiSkeletonText />;
  }

  if (!rule || !ruleId) {
    const eventRuleName = row.flattened['rule.name'] as string | undefined;
    const episodeData = parseEpisodeDataJson(row.flattened.episode_data);
    const dataRuleName =
      typeof episodeData.rule_name === 'string' ? episodeData.rule_name : undefined;
    const displayName = dataRuleName ?? eventRuleName;

    if (displayName) {
      const { groupingFields, groupingData } = getEpisodeGroupingFromRow(row);
      return (
        <span data-test-subj="episodeRuleCell">
          <span css={nameCss}>{displayName}</span>
          {groupingFields.length > 0 ? (
            <>
              {' '}
              <AlertingEpisodeGroupingTags
                inline
                fields={groupingFields}
                data={groupingData}
                data-test-subj="episodeRuleCellGroupingTags"
              />
            </>
          ) : null}
        </span>
      );
    }

    if (!ruleId) {
      return <span>{i18n.RULE_CELL_EMPTY_RULE}</span>;
    }

    return (
      <span
        css={css`
          display: inline-flex;
          align-items: center;
          block-size: 1lh;
          vertical-align: top;
          gap: ${euiTheme.size.xs};
          max-inline-size: 100%;
          color: ${euiTheme.colors.textSubdued};
        `}
        data-test-subj="episodeRuleCellMissingRule"
      >
        <EuiToolTip content={i18n.RULE_CELL_MISSING_RULE_TOOLTIP}>
          <span
            tabIndex={0}
            css={css`
              display: inline-flex;
              align-items: center;
              gap: ${euiTheme.size.xs};
              min-inline-size: 0;
            `}
          >
            <EuiIcon type="linkSlash" size="s" aria-hidden={true} />
            <span
              css={css`
                overflow: hidden;
                white-space: nowrap;
                text-overflow: ellipsis;
              `}
            >
              {i18n.RULE_CELL_MISSING_RULE_LABEL}
            </span>
          </span>
        </EuiToolTip>
        <EuiCopy
          textToCopy={ruleId}
          beforeMessage={i18n.getRuleCellCopyRuleIdTooltip(ruleId)}
          afterMessage={i18n.RULE_CELL_RULE_ID_COPIED}
        >
          {(copy) => (
            // eslint-disable-next-line @elastic/eui/require-href-for-link
            <EuiLink color="subdued" onClick={copy} data-test-subj="episodeRuleCellCopyRuleId">
              <EuiCode
                css={css`
                  display: inline-flex;
                  align-items: center;
                  padding-block: 0;
                  padding-inline: ${euiTheme.size.xs};
                  line-height: ${euiTheme.size.base};
                  font-weight: ${euiTheme.font.weight.regular};
                  color: ${euiTheme.colors.textSubdued};
                `}
              >
                {ruleId.slice(0, SHORT_RULE_ID_LENGTH)}
              </EuiCode>
            </EuiLink>
          )}
        </EuiCopy>
      </span>
    );
  }

  const { groupingFields, groupingData } = getEpisodeGroupingFromRow(
    row,
    rule.grouping?.fields ?? []
  );
  const showQuery = rowHeight !== ROWS_HEIGHT_OPTIONS.single;
  const episode = row.flattened as unknown as AlertEpisode;
  // `source_id` means the row came from a source fetch, not that the rule is classic. Mixed
  // rows (classic alert, native v2 rule) keep the v2 href and flyout.
  const sourceRuleInfo =
    isSourceEpisode(episode) && !isNativeV2Rule(rule)
      ? { category: episode.rule_category }
      : undefined;
  // The href stays on the link either way, so opening the rule page in a new tab keeps working.
  const detailsHref = getRuleDetailsHref(ruleId, !!sourceRuleInfo) || undefined;
  const nameLinkProps = onRuleNameClick
    ? getRouterLinkProps({
        href: detailsHref,
        onClick: () => onRuleNameClick(ruleId, sourceRuleInfo),
      })
    : { href: detailsHref };

  return (
    <span data-test-subj="episodeRuleCell">
      {/* eslint-disable-next-line @elastic/eui/require-href-for-link -- source rules may have no details route */}
      <EuiLink {...nameLinkProps} css={nameCss} data-test-subj="episodeRuleCellNameLink">
        {rule.metadata.name}
      </EuiLink>
      {groupingFields.length > 0 ? (
        <>
          {' '}
          <AlertingEpisodeGroupingTags
            inline
            fields={groupingFields}
            data={groupingData}
            dataView={sourceDataViewsByRule?.get(ruleId)}
            data-test-subj="episodeRuleCellGroupingTags"
          />
        </>
      ) : null}
      {showQuery && rule.query ? (
        <>
          <br />
          <EuiCode
            transparentBackground
            css={css`
              padding: 0;
              color: ${euiTheme.colors.mediumShade};
              font-weight: ${euiTheme.font.weight.regular};
            `}
            data-test-subj="episodeRuleCellBreachQuery"
          >
            {getBreachEsqlQuery(rule.query)}
          </EuiCode>
        </>
      ) : null}
    </span>
  );
};

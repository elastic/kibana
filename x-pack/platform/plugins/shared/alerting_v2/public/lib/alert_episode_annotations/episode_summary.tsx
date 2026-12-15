/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment, useEffect, useLayoutEffect, useState } from 'react';
import moment from 'moment';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiSpacer,
  EuiText,
  EuiTitle,
  EuiToolTip,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { HttpStart } from '@kbn/core/public';
import { useStartEpisodeInvestigation } from '@kbn/alerting-v2-episodes-ui/hooks/use_start_episode_investigation';
import {
  EPISODE_DURATION_COLUMN,
  EPISODE_RECOVERED_COLUMN,
  EPISODE_START_COLUMN,
  EPISODE_STATE_COLUMN,
} from '../../../common/alert_episode_annotations';
import type { ClickedEpisode, EpisodeClick } from './annotation_click_action';

/** Looks up what the annotation rows do not carry: rule names and investigations. */
export interface EpisodeLookups {
  /** Resolves rule names by ID; IDs it cannot resolve are left out. */
  getRuleNames: (ruleIds: string[]) => Promise<Record<string, string>>;
  /**
   * Titles of the investigations each episode is in, by episode ID; undefined when the
   * investigations cannot be looked up.
   */
  getInvestigations: (episodeIds: string[]) => Promise<Record<string, string[]> | undefined>;
}

/** What a click on the summary can do; only the click popover has them. */
export interface EpisodeSummaryActions {
  http: HttpStart;
  onViewDetails: (episodeId: string) => void;
  onOpenRule: (ruleId: string) => void;
  onOpenList: () => void;
}

interface EpisodeSummaryProps {
  click: EpisodeClick;
  /**
   * The click popover's rule names, investigations and links. Without them the summary is the
   * chart's hover: each episode's status, duration and end time.
   */
  popover?: { lookups: EpisodeLookups; actions: EpisodeSummaryActions };
}

const TIME_FORMAT = 'MMM D, YYYY @ HH:mm:ss.SSS';
/** The hover's short summary of each episode, in this order. */
const HOVER_EXTRAS = [
  EPISODE_STATE_COLUMN,
  EPISODE_START_COLUMN,
  EPISODE_DURATION_COLUMN,
  EPISODE_RECOVERED_COLUMN,
] as const;
/** Columns holding a time, shown formatted. */
const TIME_EXTRAS = new Set<string>([EPISODE_START_COLUMN, EPISODE_RECOVERED_COLUMN]);
/** Five rows, and a count of the rest. */
const DISPLAYED_COUNT_OF_ROWS = 5;
/** The episode is opened from its row's "View details" link, so its ID is not listed. */
const HIDDEN_EXTRAS = new Set(['episode.id']);
/** Rows shown under another name than their column: the rule row shows the rule's name. */
const EXTRA_LABELS: Record<string, string> = {
  'episode.status': i18n.translate('xpack.alertingV2.annotationClickPopover.statusLabel', {
    defaultMessage: 'Status',
  }),
  [EPISODE_START_COLUMN]: i18n.translate('xpack.alertingV2.annotationClickPopover.startedAtLabel', {
    defaultMessage: 'Started at',
  }),
  [EPISODE_RECOVERED_COLUMN]: i18n.translate(
    'xpack.alertingV2.annotationClickPopover.endedAtLabel',
    {
      defaultMessage: 'Ended at',
    }
  ),
  duration: i18n.translate('xpack.alertingV2.annotationClickPopover.durationLabel', {
    defaultMessage: 'Duration',
  }),
  reason: i18n.translate('xpack.alertingV2.annotationClickPopover.reasonLabel', {
    defaultMessage: 'Reason',
  }),
  'rule.id': i18n.translate('xpack.alertingV2.annotationClickPopover.ruleLabel', {
    defaultMessage: 'Rule',
  }),
};

/** A column without a label above reads as words: "recovered_at" becomes "Recovered at". */
const getExtraLabel = (name: string): string => {
  const label = EXTRA_LABELS[name];
  if (label) {
    return label;
  }
  const words = name.replace(/[._]+/g, ' ').trim();
  return `${words.charAt(0).toUpperCase()}${words.slice(1)}`;
};
/** A missing value shows as the chart's field formatter shows it. */
const NULL_VALUE = '(null)';

const styles = {
  panel: css({
    width: 383,
    maxHeight: '70vh',
    overflowY: 'auto',
    fontSize: 12,
    lineHeight: '18px',
  }),
  row: ({ euiTheme }: UseEuiTheme) =>
    css({ padding: `${euiTheme.size.s} ${euiTheme.size.m} ${euiTheme.size.s} ${euiTheme.size.s}` }),
  extras: ({ euiTheme }: UseEuiTheme) =>
    css({ color: euiTheme.colors.darkShade, marginTop: euiTheme.size.s }),
  // Names take the room they need, up to half the row; values take the rest. Both stay on one
  // line, and `minWidth: 0` lets a flex item shrink below its text so it can be cut.
  // The row's column too, or one long field would widen the whole row past the panel
  rowContent: css({ minWidth: 0 }),
  extraKey: css({ maxWidth: '50%', minWidth: 0 }),
  extraValue: css({ minWidth: 0, textAlign: 'right' }),
  truncate: css({
    display: 'block',
    maxWidth: '100%',
    overflow: 'hidden',
    textOverflow: 'ellipsis',
    whiteSpace: 'nowrap',
    // A link without href renders a button, which aligns its text to the left
    textAlign: 'inherit',
  }),
  viewDetails: ({ euiTheme }: UseEuiTheme) => css({ marginTop: euiTheme.size.xs }),
  footer: ({ euiTheme }: UseEuiTheme) =>
    css({
      textAlign: 'right',
      padding: `${euiTheme.size.s} ${euiTheme.size.m} ${euiTheme.size.s} ${euiTheme.size.s}`,
    }),
};

const formatTime = (time: string): string => moment(time).format(TIME_FORMAT);

/**
 * The start and end times show when the row's own time is not already that time: the end marker
 * lists the start, the start marker and the range list the end, once the episode has ended.
 */
const isShownExtra = (name: string, value: unknown, { time }: ClickedEpisode): boolean =>
  !TIME_EXTRAS.has(name) ||
  (value !== null && value !== undefined && !moment(String(value)).isSame(time));

const getIconType = (episode: ClickedEpisode): string => {
  if (episode.isRange) {
    return 'stopFill';
  }
  return episode.icon === 'alert' ? 'warning' : (episode.icon ?? 'empty');
};

/**
 * Text on one line, cut with an ellipsis when it does not fit; the full text then shows in a
 * tooltip. With `onClick`, it renders as a link.
 */
const TruncatedText = ({
  text,
  onClick,
  'data-test-subj': dataTestSubj,
}: {
  text: string;
  onClick?: () => void;
  'data-test-subj'?: string;
}) => {
  // State, not a ref: the element is replaced when it moves into the tooltip, and is observed again
  const [node, setNode] = useState<HTMLElement | null>(null);
  const [isTruncated, setIsTruncated] = useState(false);
  // Measured after layout, when the text changes (a rule name replacing its ID), and when the
  // field's width changes
  useLayoutEffect(() => {
    if (!node) {
      return;
    }
    const measure = () => setIsTruncated(node.scrollWidth > node.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    return () => observer.disconnect();
  }, [node, text]);

  const content = onClick ? (
    <EuiLink ref={setNode} css={styles.truncate} onClick={onClick} data-test-subj={dataTestSubj}>
      {text}
    </EuiLink>
  ) : (
    <span ref={setNode} css={styles.truncate} data-test-subj={dataTestSubj}>
      {text}
    </span>
  );
  return isTruncated ? (
    <EuiToolTip content={text} display="block">
      {content}
    </EuiToolTip>
  ) : (
    content
  );
};

const renderExtraValue = ({
  name,
  value,
  episode,
  ruleNames,
  onOpenRule,
}: {
  name: string;
  value: unknown;
  episode: ClickedEpisode;
  ruleNames: Record<string, string>;
  onOpenRule?: (ruleId: string) => void;
}) => {
  if (value === null || value === undefined) {
    return <TruncatedText text={NULL_VALUE} />;
  }
  if (TIME_EXTRAS.has(name)) {
    return <TruncatedText text={formatTime(String(value))} />;
  }
  if (name === 'rule.id' && episode.ruleId !== undefined) {
    const { ruleId } = episode;
    return (
      <TruncatedText
        // The ID until the name loads, or when the rule cannot be read
        text={ruleNames[ruleId] ?? ruleId}
        onClick={onOpenRule ? () => onOpenRule(ruleId) : undefined}
        data-test-subj="alertingV2AnnotationPopoverOpenRule"
      />
    );
  }
  return <TruncatedText text={String(value)} />;
};

const Separator = () => (
  <>
    <EuiSpacer size="xs" />
    <EuiHorizontalRule margin="none" />
    <EuiSpacer size="xs" />
  </>
);

/** "View details" and "Start investigation" under an episode in the click popover. */
const EpisodeRowActions = ({
  episodeId,
  http,
  onViewDetails,
}: {
  episodeId: string;
  http: HttpStart;
  onViewDetails: (episodeId: string) => void;
}) => {
  const {
    isAvailable: isStartInvestigationAvailable,
    status: startInvestigationStatus,
    start: startInvestigation,
  } = useStartEpisodeInvestigation({ http, episodeIds: [episodeId] });
  return (
    <div css={styles.viewDetails}>
      <EuiLink
        onClick={() => onViewDetails(episodeId)}
        data-test-subj="alertingV2AnnotationPopoverViewDetails"
      >
        {i18n.translate('xpack.alertingV2.annotationClickPopover.viewDetails', {
          defaultMessage: 'View details',
        })}
      </EuiLink>
      {isStartInvestigationAvailable && (
        <>
          {' · '}
          {startInvestigationStatus === 'started' ? (
            <span data-test-subj="alertingV2AnnotationPopoverInvestigationStarted">
              {i18n.translate('xpack.alertingV2.annotationClickPopover.investigationStarted', {
                defaultMessage: 'Investigation started',
              })}
            </span>
          ) : (
            <EuiLink
              onClick={startInvestigation}
              disabled={startInvestigationStatus === 'starting'}
              color={startInvestigationStatus === 'failed' ? 'danger' : 'primary'}
              data-test-subj="alertingV2AnnotationPopoverStartInvestigation"
            >
              {startInvestigationStatus === 'starting'
                ? i18n.translate('xpack.alertingV2.annotationClickPopover.startingInvestigation', {
                    defaultMessage: 'Starting…',
                  })
                : startInvestigationStatus === 'failed'
                  ? i18n.translate(
                      'xpack.alertingV2.annotationClickPopover.startInvestigationFailed',
                      {
                        defaultMessage: 'Failed, try again',
                      }
                    )
                  : i18n.translate('xpack.alertingV2.annotationClickPopover.startInvestigation', {
                      defaultMessage: 'Start investigation',
                    })}
            </EuiLink>
          )}
        </>
      )}
    </div>
  );
};

const EpisodeRow = ({
  episode,
  ruleNames,
  investigations,
  actions,
}: {
  episode: ClickedEpisode;
  ruleNames: Record<string, string>;
  /** Titles of the investigations the episode is in; undefined until known, or when unavailable. */
  investigations: string[] | undefined;
  actions?: EpisodeSummaryActions;
}) => (
  <div css={styles.row}>
    <EuiFlexGroup gutterSize="xs" responsive={false}>
      <EuiFlexItem grow={false}>
        <EuiIcon type={getIconType(episode)} color={episode.color} aria-hidden={true} />
      </EuiFlexItem>
      <EuiFlexItem css={styles.rowContent}>
        <EuiTitle size="xxxs">
          <h6>{episode.label ?? episode.episodeId}</h6>
        </EuiTitle>
        <EuiFlexItem>
          {episode.isRange && episode.endTime
            ? `${formatTime(episode.time)} — ${formatTime(episode.endTime)}`
            : formatTime(episode.time)}
        </EuiFlexItem>
        <div css={styles.extras}>
          {getShownExtras(episode, actions !== undefined)
            .filter(
              ([name, value]) => !HIDDEN_EXTRAS.has(name) && isShownExtra(name, value, episode)
            )
            .map(([name, value]) => (
              <EuiFlexGroup gutterSize="s" key={name} responsive={false}>
                <EuiFlexItem grow={false} css={styles.extraKey}>
                  <TruncatedText text={`${getExtraLabel(name)}:`} />
                </EuiFlexItem>
                <EuiFlexItem css={styles.extraValue}>
                  {renderExtraValue({
                    name,
                    value,
                    episode,
                    ruleNames,
                    onOpenRule: actions?.onOpenRule,
                  })}
                </EuiFlexItem>
              </EuiFlexGroup>
            ))}
          {investigations && (
            <EuiFlexGroup gutterSize="s" responsive={false}>
              <EuiFlexItem grow={false} css={styles.extraKey}>
                <TruncatedText
                  text={i18n.translate('xpack.alertingV2.annotationClickPopover.investigation', {
                    defaultMessage: 'Investigation:',
                  })}
                />
              </EuiFlexItem>
              <EuiFlexItem css={styles.extraValue}>
                <TruncatedText
                  text={
                    investigations.length > 0
                      ? investigations.join(', ')
                      : i18n.translate('xpack.alertingV2.annotationClickPopover.noInvestigation', {
                          defaultMessage: 'None',
                        })
                  }
                  data-test-subj="alertingV2AnnotationPopoverInvestigation"
                />
              </EuiFlexItem>
            </EuiFlexGroup>
          )}
        </div>
        {actions && (
          <EpisodeRowActions
            episodeId={episode.episodeId}
            http={actions.http}
            onViewDetails={actions.onViewDetails}
          />
        )}
      </EuiFlexItem>
    </EuiFlexGroup>
  </div>
);

/**
 * The popover lists every extra column, empty ones too (such as a reason the rule has no template
 * for). The hover lists only the status, duration and end time.
 */
const getShownExtras = (episode: ClickedEpisode, isPopover: boolean): Array<[string, unknown]> =>
  isPopover
    ? Object.entries(episode.extras)
    : HOVER_EXTRAS.filter((name) => name in episode.extras).map((name) => [
        name,
        episode.extras[name],
      ]);

/**
 * Rule names and investigations of the shown episodes, filled in as the lookups resolve. The
 * hover has no lookups, so it sends no requests.
 */
const useEpisodeLookups = (shown: ClickedEpisode[], lookups: EpisodeLookups | undefined) => {
  const [ruleNames, setRuleNames] = useState<Record<string, string>>({});
  const [investigations, setInvestigations] = useState<Record<string, string[]> | undefined>();
  const episodeIdsKey = [...new Set(shown.map(({ episodeId }) => episodeId))].sort().join(',');
  useEffect(() => {
    if (!lookups) {
      return;
    }
    let isCurrent = true;
    lookups
      .getInvestigations(episodeIdsKey.split(','))
      .then((found) => isCurrent && setInvestigations(found))
      // The rows leave the investigation out
      .catch(() => {});
    return () => {
      isCurrent = false;
    };
  }, [episodeIdsKey, lookups]);
  const ruleIdsKey = [...new Set(shown.flatMap(({ ruleId }) => (ruleId ? [ruleId] : [])))]
    .sort()
    .join(',');
  useEffect(() => {
    let isCurrent = true;
    const ruleIds = ruleIdsKey ? ruleIdsKey.split(',') : [];
    if (lookups && ruleIds.length > 0) {
      lookups
        .getRuleNames(ruleIds)
        .then((names) => isCurrent && setRuleNames(names))
        // The rows keep showing rule IDs
        .catch(() => {});
    }
    return () => {
      isCurrent = false;
    };
  }, [ruleIdsKey, lookups]);
  return { ruleNames, investigations };
};

/**
 * The alert episodes under an annotation, for the chart's hover and the click popover: both read
 * the same rows. The hover is a short summary; the popover adds every field and its links.
 */
export const EpisodeSummary = ({ click, popover }: EpisodeSummaryProps) => {
  const shown = click.episodes.slice(0, DISPLAYED_COUNT_OF_ROWS);
  const { ruleNames, investigations } = useEpisodeLookups(shown, popover?.lookups);
  const actions = popover?.actions;
  const skipped = click.skippedCount + click.episodes.length - shown.length;
  const showListLink = actions !== undefined && (click.episodeIds.length > 1 || skipped > 0);
  return (
    <div
      css={styles.panel}
      data-test-subj={actions ? 'alertingV2AnnotationPopover' : 'alertingV2AnnotationHover'}
    >
      {shown.map((episode, index) => (
        // Rows can share an episode: its start and end markers can fall in one bucket.
        <Fragment key={`${episode.episodeId}-${episode.time}-${index}`}>
          {index > 0 && <Separator />}
          <EpisodeRow
            episode={episode}
            ruleNames={ruleNames}
            investigations={investigations?.[episode.episodeId]}
            actions={actions}
          />
        </Fragment>
      ))}
      {(showListLink || skipped > 0 || !actions) && (
        <>
          <Separator />
          <div css={styles.footer}>
            {skipped > 0 &&
              i18n.translate('xpack.alertingV2.annotationClickPopover.skipped', {
                defaultMessage: '+{count} more… ',
                values: { count: skipped },
              })}
            {showListLink && actions && (
              <EuiLink
                onClick={actions.onOpenList}
                data-test-subj="alertingV2AnnotationPopoverOpenList"
              >
                {i18n.translate('xpack.alertingV2.annotationClickPopover.openList', {
                  defaultMessage: 'View all in the episodes list',
                })}
              </EuiLink>
            )}
            {!actions && (
              <EuiText size="xs" color="subdued" component="span">
                {i18n.translate('xpack.alertingV2.annotationHover.clickHint', {
                  defaultMessage: 'Click for more information and actions',
                })}
              </EuiText>
            )}
          </div>
        </>
      )}
    </div>
  );
};

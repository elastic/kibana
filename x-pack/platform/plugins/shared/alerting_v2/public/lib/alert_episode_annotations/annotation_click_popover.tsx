/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment, useEffect, useLayoutEffect, useState } from 'react';
import moment from 'moment';
import ReactDOM from 'react-dom';
import {
  EuiFlexGroup,
  EuiFlexItem,
  EuiHorizontalRule,
  EuiIcon,
  EuiLink,
  EuiPopover,
  EuiSpacer,
  EuiTitle,
  EuiToolTip,
  type UseEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import type { CoreStart, HttpStart } from '@kbn/core/public';
import { useStartEpisodeInvestigation } from '@kbn/alerting-v2-episodes-ui/hooks/use_start_episode_investigation';
import { EPISODE_RECOVERED_COLUMN } from '../../../common/alert_episode_annotations';
import type { ClickedEpisode, EpisodeClick } from './annotation_click_action';

interface Position {
  x: number;
  y: number;
}

let lastPointer: Position = { x: 0, y: 0 };
let isTracking = false;

/** The annotation click event carries no coordinates, so the popover anchors to the last press. */
export const trackPointer = (): void => {
  if (isTracking) {
    return;
  }
  isTracking = true;
  window.addEventListener(
    'pointerdown',
    ({ clientX, clientY }) => {
      lastPointer = { x: clientX, y: clientY };
    },
    true
  );
};

interface PopoverProps {
  click: EpisodeClick;
  http: HttpStart;
  onClose: () => void;
  onViewDetails: (episodeId: string) => void;
  onOpenRule: (ruleId: string) => void;
  onOpenList: () => void;
  /** Resolves rule names by ID; IDs it cannot resolve are left out. */
  getRuleNames: (ruleIds: string[]) => Promise<Record<string, string>>;
  /**
   * Titles of the investigations each episode is in, by episode ID; undefined when the
   * investigations cannot be looked up.
   */
  getInvestigations: (episodeIds: string[]) => Promise<Record<string, string[]> | undefined>;
}

const TIME_FORMAT = 'MMM D, YYYY @ HH:mm:ss.SSS';
/** The chart's hover shows five rows and counts the rest. */
const DISPLAYED_COUNT_OF_ROWS = 5;
/** The episode is opened from its row's "View details" link, so its ID is not listed. */
const HIDDEN_EXTRAS = new Set(['episode.id']);
/** Rows shown under another name than their column: the rule row shows the rule's name. */
const EXTRA_LABELS: Record<string, string> = {
  'episode.status': i18n.translate('xpack.alertingV2.annotationClickPopover.statusLabel', {
    defaultMessage: 'Status',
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
/** The chart's hover shows a missing value as its field formatter does. */
const NULL_VALUE = '(null)';

/** The layout of the chart's annotation hover, so a click shows the same panel. */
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
 * The end time shows for episodes that have ended, and not on the end marker's own row, which
 * already shows it as its time.
 */
const isShownExtra = (name: string, value: unknown, { time }: ClickedEpisode): boolean =>
  name !== EPISODE_RECOVERED_COLUMN ||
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
  onOpenRule: (ruleId: string) => void;
}) => {
  if (value === null || value === undefined) {
    return <TruncatedText text={NULL_VALUE} />;
  }
  if (name === EPISODE_RECOVERED_COLUMN) {
    return <TruncatedText text={formatTime(String(value))} />;
  }
  if (name === 'rule.id' && episode.ruleId !== undefined) {
    const { ruleId } = episode;
    return (
      <TruncatedText
        // The ID until the name loads, or when the rule cannot be read
        text={ruleNames[ruleId] ?? ruleId}
        onClick={() => onOpenRule(ruleId)}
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

const EpisodeRow = ({
  episode,
  ruleNames,
  investigations,
  http,
  onViewDetails,
  onOpenRule,
}: {
  episode: ClickedEpisode;
  ruleNames: Record<string, string>;
  /** Titles of the investigations the episode is in; undefined until known, or when unavailable. */
  investigations: string[] | undefined;
  http: HttpStart;
  onViewDetails: (episodeId: string) => void;
  onOpenRule: (ruleId: string) => void;
}) => {
  const {
    isAvailable: isStartInvestigationAvailable,
    status: startInvestigationStatus,
    start: startInvestigation,
  } = useStartEpisodeInvestigation({ http, episodeIds: [episode.episodeId] });
  return (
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
          {/* Every extra column, empty ones too (such as a reason the rule has no template for) */}
          <div css={styles.extras}>
            {Object.entries(episode.extras)
              .filter(
                ([name, value]) => !HIDDEN_EXTRAS.has(name) && isShownExtra(name, value, episode)
              )
              .map(([name, value]) => (
                <EuiFlexGroup gutterSize="s" key={name} responsive={false}>
                  <EuiFlexItem grow={false} css={styles.extraKey}>
                    <TruncatedText text={`${getExtraLabel(name)}:`} />
                  </EuiFlexItem>
                  <EuiFlexItem css={styles.extraValue}>
                    {renderExtraValue({ name, value, episode, ruleNames, onOpenRule })}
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
                        : i18n.translate(
                            'xpack.alertingV2.annotationClickPopover.noInvestigation',
                            {
                              defaultMessage: 'None',
                            }
                          )
                    }
                    data-test-subj="alertingV2AnnotationPopoverInvestigation"
                  />
                </EuiFlexItem>
              </EuiFlexGroup>
            )}
          </div>
          <div css={styles.viewDetails}>
            <EuiLink
              onClick={() => onViewDetails(episode.episodeId)}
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
                    {i18n.translate(
                      'xpack.alertingV2.annotationClickPopover.investigationStarted',
                      {
                        defaultMessage: 'Investigation started',
                      }
                    )}
                  </span>
                ) : (
                  <EuiLink
                    onClick={startInvestigation}
                    disabled={startInvestigationStatus === 'starting'}
                    color={startInvestigationStatus === 'failed' ? 'danger' : 'primary'}
                    data-test-subj="alertingV2AnnotationPopoverStartInvestigation"
                  >
                    {startInvestigationStatus === 'starting'
                      ? i18n.translate(
                          'xpack.alertingV2.annotationClickPopover.startingInvestigation',
                          {
                            defaultMessage: 'Starting…',
                          }
                        )
                      : startInvestigationStatus === 'failed'
                        ? i18n.translate(
                            'xpack.alertingV2.annotationClickPopover.startInvestigationFailed',
                            {
                              defaultMessage: 'Failed, try again',
                            }
                          )
                        : i18n.translate(
                            'xpack.alertingV2.annotationClickPopover.startInvestigation',
                            {
                              defaultMessage: 'Start investigation',
                            }
                          )}
                  </EuiLink>
                )}
              </>
            )}
          </div>
        </EuiFlexItem>
      </EuiFlexGroup>
    </div>
  );
};

const AnnotationClickPopover = ({
  click,
  http,
  onClose,
  onViewDetails,
  onOpenRule,
  onOpenList,
  getRuleNames,
  getInvestigations,
}: PopoverProps) => {
  const shown = click.episodes.slice(0, DISPLAYED_COUNT_OF_ROWS);
  const [ruleNames, setRuleNames] = useState<Record<string, string>>({});
  const [investigations, setInvestigations] = useState<Record<string, string[]> | undefined>();
  const episodeIdsKey = [...new Set(shown.map(({ episodeId }) => episodeId))].sort().join(',');
  useEffect(() => {
    let isCurrent = true;
    getInvestigations(episodeIdsKey.split(','))
      .then((found) => isCurrent && setInvestigations(found))
      // The rows leave the investigation out
      .catch(() => {});
    return () => {
      isCurrent = false;
    };
  }, [episodeIdsKey, getInvestigations]);
  const ruleIdsKey = [...new Set(shown.flatMap(({ ruleId }) => (ruleId ? [ruleId] : [])))]
    .sort()
    .join(',');
  useEffect(() => {
    let isCurrent = true;
    const ruleIds = ruleIdsKey ? ruleIdsKey.split(',') : [];
    if (ruleIds.length > 0) {
      getRuleNames(ruleIds)
        .then((names) => isCurrent && setRuleNames(names))
        // The rows keep showing rule IDs
        .catch(() => {});
    }
    return () => {
      isCurrent = false;
    };
  }, [ruleIdsKey, getRuleNames]);
  const skipped = click.skippedCount + click.episodes.length - shown.length;
  const showListLink = click.episodeIds.length > 1 || skipped > 0;
  return (
    <EuiPopover
      isOpen
      closePopover={onClose}
      anchorPosition="downCenter"
      panelPaddingSize="none"
      button={<div style={{ width: 1, height: 1 }} />}
    >
      <div css={styles.panel} data-test-subj="alertingV2AnnotationPopover">
        {shown.map((episode, index) => (
          // Rows can share an episode: its start and end markers can fall in one bucket.
          <Fragment key={`${episode.episodeId}-${episode.time}-${index}`}>
            {index > 0 && <Separator />}
            <EpisodeRow
              episode={episode}
              ruleNames={ruleNames}
              investigations={investigations?.[episode.episodeId]}
              http={http}
              onViewDetails={onViewDetails}
              onOpenRule={onOpenRule}
            />
          </Fragment>
        ))}
        {showListLink && (
          <>
            <Separator />
            <div css={styles.footer}>
              {skipped > 0 &&
                i18n.translate('xpack.alertingV2.annotationClickPopover.skipped', {
                  defaultMessage: '+{count} more… ',
                  values: { count: skipped },
                })}
              <EuiLink onClick={onOpenList} data-test-subj="alertingV2AnnotationPopoverOpenList">
                {i18n.translate('xpack.alertingV2.annotationClickPopover.openList', {
                  defaultMessage: 'View all in the episodes list',
                })}
              </EuiLink>
            </div>
          </>
        )}
      </div>
    </EuiPopover>
  );
};

let container: HTMLElement | undefined;

const close = (): void => {
  if (container) {
    ReactDOM.unmountComponentAtNode(container);
    container.remove();
    container = undefined;
  }
};

/** Opens the popover at the last pointer position; opening another one replaces it. */
export const openAnnotationClickPopover = (
  coreStart: CoreStart,
  click: EpisodeClick,
  handlers: Pick<
    PopoverProps,
    'onViewDetails' | 'onOpenRule' | 'onOpenList' | 'getRuleNames' | 'getInvestigations'
  >
): void => {
  close();
  container = document.createElement('div');
  // EuiPopover anchors to its wrapper, so the wrapper's container sits at the click.
  container.style.cssText = `position:fixed;left:${lastPointer.x}px;top:${lastPointer.y}px;width:1px;height:1px;`;
  document.body.appendChild(container);
  ReactDOM.render(
    coreStart.rendering.addContext(
      <AnnotationClickPopover
        click={click}
        http={coreStart.http}
        onClose={close}
        onViewDetails={(episodeId) => {
          close();
          handlers.onViewDetails(episodeId);
        }}
        onOpenRule={(ruleId) => {
          close();
          handlers.onOpenRule(ruleId);
        }}
        onOpenList={() => {
          close();
          handlers.onOpenList();
        }}
        getRuleNames={handlers.getRuleNames}
        getInvestigations={handlers.getInvestigations}
      />
    ),
    container
  );
};

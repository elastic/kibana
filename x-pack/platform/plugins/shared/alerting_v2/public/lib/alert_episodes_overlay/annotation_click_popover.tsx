/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { Fragment } from 'react';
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
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import type { CoreStart } from '@kbn/core/public';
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
  onClose: () => void;
  onOpenEpisode: (episodeId: string) => void;
  onOpenRule: (ruleId: string) => void;
  onOpenList: () => void;
}

const TIME_FORMAT = 'MMM D, YYYY @ HH:mm:ss.SSS';
/** The chart's hover shows five rows and counts the rest. */
const DISPLAYED_COUNT_OF_ROWS = 5;

const formatTime = (time: string): string => moment(time).format(TIME_FORMAT);

const getIconType = (episode: ClickedEpisode): string => {
  if (episode.isRange) {
    return 'stopFill';
  }
  return episode.icon === 'alert' ? 'warning' : episode.icon ?? 'empty';
};

const renderExtraValue = ({
  name,
  value,
  episode,
  onOpenEpisode,
  onOpenRule,
}: {
  name: string;
  value: unknown;
  episode: ClickedEpisode;
  onOpenEpisode: (episodeId: string) => void;
  onOpenRule: (ruleId: string) => void;
}) => {
  if (name === 'episode.id') {
    return (
      <EuiLink
        onClick={() => onOpenEpisode(episode.episodeId)}
        data-test-subj="alertingV2AnnotationPopoverOpenEpisode"
      >
        {String(value)}
      </EuiLink>
    );
  }
  if (name === 'rule.id' && episode.ruleId !== undefined) {
    const { ruleId } = episode;
    return (
      <EuiLink
        onClick={() => onOpenRule(ruleId)}
        data-test-subj="alertingV2AnnotationPopoverOpenRule"
      >
        {String(value)}
      </EuiLink>
    );
  }
  return String(value);
};

const EpisodeRow = ({
  episode,
  onOpenEpisode,
  onOpenRule,
}: {
  episode: ClickedEpisode;
  onOpenEpisode: (episodeId: string) => void;
  onOpenRule: (ruleId: string) => void;
}) => (
  <EuiFlexGroup gutterSize="xs" responsive={false}>
    <EuiFlexItem grow={false}>
      <EuiIcon type={getIconType(episode)} color={episode.color} aria-hidden={true} />
    </EuiFlexItem>
    <EuiFlexItem>
      <EuiTitle size="xxxs">
        <h6>{episode.label ?? episode.episodeId}</h6>
      </EuiTitle>
      <EuiText size="xs">
        {episode.isRange && episode.endTime
          ? `${formatTime(episode.time)} — ${formatTime(episode.endTime)}`
          : formatTime(episode.time)}
      </EuiText>
      <EuiSpacer size="xs" />
      {Object.entries(episode.extras)
        .filter(([, value]) => value !== null && value !== undefined)
        .map(([name, value]) => (
        <EuiFlexGroup gutterSize="s" key={name} responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiText size="xs" color="subdued">
              {name}:
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem>
            <EuiText size="xs" textAlign="right" css={{ overflowWrap: 'anywhere' }}>
              {renderExtraValue({ name, value, episode, onOpenEpisode, onOpenRule })}
            </EuiText>
          </EuiFlexItem>
        </EuiFlexGroup>
      ))}
    </EuiFlexItem>
  </EuiFlexGroup>
);

const AnnotationClickPopover = ({
  click,
  onClose,
  onOpenEpisode,
  onOpenRule,
  onOpenList,
}: PopoverProps) => {
  const shown = click.episodes.slice(0, DISPLAYED_COUNT_OF_ROWS);
  const skipped = click.episodes.length - shown.length;
  return (
    <EuiPopover
      isOpen
      closePopover={onClose}
      anchorPosition="downCenter"
      panelPaddingSize="s"
      button={<div style={{ width: 1, height: 1 }} />}
    >
      <div style={{ width: 340, maxHeight: '70vh', overflowY: 'auto' }}>
        {shown.map((episode, index) => (
          <Fragment key={episode.episodeId}>
            {index > 0 && (
              <>
                <EuiSpacer size="xs" />
                <EuiHorizontalRule margin="none" />
                <EuiSpacer size="xs" />
              </>
            )}
            <EpisodeRow episode={episode} onOpenEpisode={onOpenEpisode} onOpenRule={onOpenRule} />
          </Fragment>
        ))}
        {click.episodes.length > 1 && (
          <>
            <EuiSpacer size="xs" />
            <EuiHorizontalRule margin="none" />
            <EuiSpacer size="xs" />
            <EuiText size="xs">
              {skipped > 0 && (
                <span>
                  {i18n.translate('xpack.alertingV2.annotationClickPopover.skipped', {
                    defaultMessage: '+{count} more… ',
                    values: { count: skipped },
                  })}
                </span>
              )}
              <EuiLink onClick={onOpenList} data-test-subj="alertingV2AnnotationPopoverOpenList">
                {i18n.translate('xpack.alertingV2.annotationClickPopover.openList', {
                  defaultMessage: 'View all in the episodes list',
                })}
              </EuiLink>
            </EuiText>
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
  handlers: Pick<PopoverProps, 'onOpenEpisode' | 'onOpenRule' | 'onOpenList'>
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
        onClose={close}
        onOpenEpisode={(episodeId) => {
          close();
          handlers.onOpenEpisode(episodeId);
        }}
        onOpenRule={(ruleId) => {
          close();
          handlers.onOpenRule(ruleId);
        }}
        onOpenList={() => {
          close();
          handlers.onOpenList();
        }}
      />
    ),
    container
  );
};

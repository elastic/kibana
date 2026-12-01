/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import { EuiButtonIcon, EuiFlexGroup, EuiToolTip, useEuiTheme } from '@elastic/eui';
import type { EntityRiskLevels } from '../../../../common/api/entity_analytics/common';
import { getRiskLevelColor } from '../overview/overview_parts';
import type { SpotlightEntity } from './landscape_data';

/** ‹ · the riskiest entities as bars · ›. Current is raised with a ring, reviewed is green. */
export const QueueStepper: React.FC<{
  queue: SpotlightEntity[];
  current: SpotlightEntity;
  reviewed: Set<string>;
  onSelect: (entity: SpotlightEntity) => void;
  /** Shown in the left part, before the arrows: what picks the entities to step through. */
  leading?: React.ReactNode;
  /** Shown in the right part, after the arrows: other controls of the canvas, a divider before each. */
  trailing?: React.ReactNode[];
}> = ({ queue, current, reviewed, onSelect, leading, trailing }) => {
  const { euiTheme } = useEuiTheme();
  const index = queue.findIndex(({ id }) => id === current.id);
  const prev = index > 0 ? queue[index - 1] : undefined;
  const next = index < 0 ? queue[0] : queue[index + 1];
  const light: Record<EntityRiskLevels, string> = {
    Critical: euiTheme.colors.backgroundLightDanger,
    High: euiTheme.colors.backgroundLightRisk,
    Moderate: euiTheme.colors.backgroundLightWarning,
    Low: euiTheme.colors.backgroundBaseNeutral,
    Unknown: euiTheme.colors.backgroundBaseSubdued,
  };
  const trackWidth = Math.min(220, Math.max(140, queue.length * 22));
  const divider = (
    <div
      aria-hidden="true"
      css={{
        alignSelf: 'stretch',
        margin: `0 ${euiTheme.size.xs}`,
        borderLeft: euiTheme.border.thin,
      }}
    />
  );

  return (
    <EuiFlexGroup
      gutterSize="xs"
      alignItems="center"
      responsive={false}
      role="toolbar"
      aria-label={`Riskiest ${queue.length} entities`}
      css={{
        padding: euiTheme.size.xs,
        border: euiTheme.border.thin,
        borderRadius: euiTheme.border.radius.medium,
        background: euiTheme.colors.backgroundBasePlain,
      }}
    >
      {leading}
      {leading && divider}
      <EuiToolTip content="Previous riskiest (←)" disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="chevronSingleLeft"
          color="text"
          aria-label="Previous riskiest entity"
          isDisabled={!prev}
          onClick={() => prev && onSelect(prev)}
          data-test-subj="eaSpotlightPrev"
        />
      </EuiToolTip>
      <div
        css={{
          display: 'flex',
          alignItems: 'center',
          gap: 3,
          width: trackWidth,
          height: 24,
          margin: `0 ${euiTheme.size.xs}`,
        }}
      >
        {queue.map((entity, i) => {
          const isCurrent = entity.id === current.id;
          const isReviewed = reviewed.has(entity.id);
          const color = isReviewed
            ? isCurrent
              ? euiTheme.colors.success
              : euiTheme.colors.backgroundLightSuccess
            : isCurrent
            ? getRiskLevelColor(euiTheme, entity.level)
            : light[entity.level];
          const title = `#${i + 1} ${entity.name} · ${entity.risk.toFixed(2)}${
            isReviewed ? ' · reviewed' : ''
          }`;
          return (
            <EuiToolTip
              key={entity.id}
              content={title}
              disableScreenReaderOutput
              anchorProps={{ style: { flex: '1 1 0', display: 'flex', alignItems: 'center' } }}
            >
              <button
                type="button"
                aria-label={title}
                aria-current={isCurrent ? 'true' : undefined}
                onClick={() => onSelect(entity)}
                css={{
                  display: 'block',
                  flex: '1 1 0',
                  width: '100%',
                  height: isCurrent ? 14 : 8,
                  borderRadius: 2,
                  background: color,
                  outline: isCurrent ? `2px solid ${euiTheme.colors.primary}` : 'none',
                  outlineOffset: 1,
                  transition: 'height 150ms ease',
                }}
              />
            </EuiToolTip>
          );
        })}
      </div>
      <EuiToolTip content="Next riskiest (→)" disableScreenReaderOutput>
        <EuiButtonIcon
          iconType="chevronSingleRight"
          color="text"
          aria-label="Next riskiest entity"
          isDisabled={!next}
          onClick={() => next && onSelect(next)}
          data-test-subj="eaSpotlightNext"
        />
      </EuiToolTip>
      {trailing?.map((control, i) => (
        <React.Fragment key={i}>
          {divider}
          {control}
        </React.Fragment>
      ))}
    </EuiFlexGroup>
  );
};

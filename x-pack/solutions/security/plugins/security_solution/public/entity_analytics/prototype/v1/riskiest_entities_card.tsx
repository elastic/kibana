/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import {
  EuiBadge,
  EuiButton,
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLink,
  EuiText,
  EuiToolTip,
  useEuiOverflowScroll,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { EntityType } from '../../../../common/entity_analytics/types';
import { RiskScoreCell } from '../../components/home/entities_table/risk_score_cell';
import { EntityIconByType } from '../../components/entity_store/entity_icon_by_type';
import { GraphIcon } from '../../components/home/entities_grid/components/cells/row_actions_cell';
import { getRiskChange } from '../../pages/overview/overview_data';
import { useOverviewPeriod } from '../../pages/overview/overview_period';
import {
  whyFacts,
  type RiskiestEntitiesCard,
} from '../../pages/overview/overview_cards';
import {
  ChangeIndicator,
  OverviewCard,
  ReviewTrack,
  listCss,
  useRowCss,
} from '../../pages/overview/overview_parts';

/** Rows in view; the rest of the queue is a scroll away. */
const VISIBLE_ROWS = 6;
/** A row is 56px tall plus the hairline above it. */
const ROW_HEIGHT = 57;

/** The entity icon as the Graph's entity cards draw it: a medium icon in a 40px rounded box. */
const ICON_BOX_SIZE = 40;
const ICON_BOX_RADIUS = 12;

const EntityIconBox: React.FC<{ type: EntityType }> = ({ type }) => {
  const { euiTheme } = useEuiTheme();
  return (
    <span
      css={{
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        flexShrink: 0,
        width: ICON_BOX_SIZE,
        height: ICON_BOX_SIZE,
        borderRadius: ICON_BOX_RADIUS,
        background: euiTheme.colors.backgroundBaseSubdued,
      }}
    >
      <EuiIcon type={EntityIconByType[type]} size="m" color="primary" aria-hidden={true} />
    </span>
  );
};

const INVESTIGATE_IN_RISK_GRAPH = 'Investigate in risk graph';

/** Shown on hover, at their own width, so they sit against the change and the score on the right. */
const actionsCss = css`
  display: none;
  flex-grow: 0;
  flex-shrink: 0;
  li:hover &,
  li:focus-within & {
    display: flex;
  }
`;

/**
 * v.1 Riskiest entities: the whole review queue in a scrolling list, entity names as the links of
 * the All entities table, and the Graph's entity icons.
 */
export const RiskiestEntitiesCardV1: React.FC<React.ComponentProps<typeof RiskiestEntitiesCard>> = ({
  queue,
  reviewed,
  links,
  onOpen,
  onInvestigate,
}) => {
  const rowCss = useRowCss();
  const scrollCss = useEuiOverflowScroll('y', true);
  const { days, phrase } = useOverviewPeriod();
  const done = queue.filter(({ id }) => reviewed.has(id)).length;
  const next = queue.find(({ id }) => !reviewed.has(id));
  return (
    <OverviewCard
      title="Riskiest entities"
      description={
        <span title={`${done} of the ${queue.length} riskiest reviewed`}>
          <ReviewTrack
            levels={queue.map(({ level }) => level)}
            reviewed={queue.map(({ id }) => reviewed.has(id))}
          />
          <strong>{done}</strong>
          {` of ${queue.length} reviewed`}
        </span>
      }
      actions={
        next ? (
          <EuiButton size="s" iconType="play" {...links.riskLandscape({ entityId: next.id })}>
            {done ? 'Continue review' : 'Start review'}
          </EuiButton>
        ) : (
          <EuiButton size="s" color="success" iconType="checkCircleFill" {...links.riskLandscape()}>
            {'All reviewed'}
          </EuiButton>
        )
      }
    >
      <ol
        css={[listCss, scrollCss, { maxHeight: VISIBLE_ROWS * ROW_HEIGHT }]}
        // Scrollable regions must be reachable by keyboard.
        // eslint-disable-next-line jsx-a11y/no-noninteractive-tabindex
        tabIndex={0}
        aria-label={`The ${queue.length} riskiest entities`}
        data-test-subj="eaOverviewRiskiestEntitiesList"
      >
        {queue.map((entity) => {
          const facts = whyFacts(entity);
          return (
            <li key={entity.id}>
              <div css={rowCss} onClick={() => onOpen(entity)} role="presentation">
                <EntityIconBox type={entity.type as EntityType} />
                <EuiFlexItem css={{ minWidth: 0 }}>
                  <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
                    <EuiText size="s" className="eui-textTruncate">
                      <EuiLink
                        onClick={(event: React.MouseEvent) => {
                          event.stopPropagation();
                          onOpen(entity);
                        }}
                        title={`Open ${entity.name}`}
                        data-test-subj="eaOverviewRiskiestEntityName"
                      >
                        {entity.name}
                      </EuiLink>
                    </EuiText>
                    {reviewed.has(entity.id) && (
                      <EuiBadge color="success" iconType="checkCircleFill">
                        {'Reviewed'}
                      </EuiBadge>
                    )}
                  </EuiFlexGroup>
                  <EuiText
                    size="xs"
                    color="subdued"
                    className="eui-textTruncate"
                    title={facts.join(' · ')}
                  >
                    {facts.join(' · ')}
                  </EuiText>
                </EuiFlexItem>
                <EuiFlexGroup
                  gutterSize="xs"
                  responsive={false}
                  css={actionsCss}
                  data-test-subj="eaOverviewRiskiestRowActions"
                >
                  <EuiToolTip content="Investigate in timeline" disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType="timeline"
                      size="xs"
                      color="text"
                      aria-label={`Investigate ${entity.name}`}
                      onClick={(event: React.MouseEvent) => {
                        event.stopPropagation();
                        onInvestigate(entity);
                      }}
                    />
                  </EuiToolTip>
                  <EuiToolTip content={INVESTIGATE_IN_RISK_GRAPH} disableScreenReaderOutput>
                    <EuiButtonIcon
                      iconType={GraphIcon}
                      size="xs"
                      color="text"
                      aria-label={`${INVESTIGATE_IN_RISK_GRAPH}: ${entity.name}`}
                      data-test-subj="eaOverviewRiskiestInvestigateInRiskGraph"
                      {...links.riskLandscape({ entityId: entity.id })}
                    />
                  </EuiToolTip>
                </EuiFlexGroup>
                <ChangeIndicator
                  value={getRiskChange(entity, days)}
                  decimals={1}
                  title={`Risk score change ${phrase}`}
                />
                <div css={{ minWidth: 56, textAlign: 'right' }}>
                  <RiskScoreCell riskScore={entity.risk} />
                </div>
              </div>
            </li>
          );
        })}
      </ol>
    </OverviewCard>
  );
};

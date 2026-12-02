/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { SignalCard } from '../../home/needs_attention_tiles/signal_card';
import type { SignalCardData } from '../../home/needs_attention_tiles/data';
import type { AgentInventoryRow } from '../types';
import {
  AI_AGENT_TILE_IDS,
  matchesTile,
  type AiAgentTileId,
  type TileContext,
} from './agent_filters';
import {
  TILE_PERSON_WATCHLISTS_DESCRIPTION,
  TILE_PERSON_WATCHLISTS_TITLE,
  TILE_SUSPICIOUS_ACTIVITY_DESCRIPTION,
  TILE_SUSPICIOUS_ACTIVITY_TITLE,
  TILE_UNSANCTIONED_DESCRIPTION,
  TILE_UNSANCTIONED_TITLE,
} from '../translations';

export const AI_AGENT_TILES_TEST_ID = 'aiAgentTiles';

const TILE_TEXT: Readonly<Record<AiAgentTileId, { title: string; description: string }>> = {
  suspiciousActivity: {
    title: TILE_SUSPICIOUS_ACTIVITY_TITLE,
    description: TILE_SUSPICIOUS_ACTIVITY_DESCRIPTION,
  },
  unsanctioned: { title: TILE_UNSANCTIONED_TITLE, description: TILE_UNSANCTIONED_DESCRIPTION },
  personWatchlists: {
    title: TILE_PERSON_WATCHLISTS_TITLE,
    description: TILE_PERSON_WATCHLISTS_DESCRIPTION,
  },
};

/** What a count above zero means: danger for suspicious activity, a warning for the rest. */
const TILE_TONE: Readonly<Record<AiAgentTileId, 'danger' | 'warning'>> = {
  suspiciousActivity: 'danger',
  unsanctioned: 'warning',
  personWatchlists: 'warning',
};

export interface AiAgentTilesProps {
  readonly rows: readonly AgentInventoryRow[];
  readonly isLoading: boolean;
  readonly context: TileContext;
  readonly activeTile: AiAgentTileId | null;
  readonly onToggleTile: (tileId: AiAgentTileId) => void;
  /** Replaces a tile's default description, such as the watchlist sources behind Unsanctioned. */
  readonly descriptions?: Partial<Record<AiAgentTileId, string>>;
}

/** The analyst's jobs as signal cards: each counts agents and toggles the table filter. */
export const AiAgentTiles = ({
  rows,
  isLoading,
  context,
  activeTile,
  onToggleTile,
  descriptions,
}: AiAgentTilesProps) => {
  const { euiTheme } = useEuiTheme();
  const cards = useMemo(
    () =>
      AI_AGENT_TILE_IDS.map(
        (tileId): { tileId: AiAgentTileId; card: SignalCardData<AiAgentTileId> } => {
          const { title } = TILE_TEXT[tileId];
          const description = descriptions?.[tileId] ?? TILE_TEXT[tileId].description;
          return {
            tileId,
            card: {
              id: tileId,
              title,
              description,
              filterLabel: title,
              value: rows.filter((row) => matchesTile(tileId, row, context)).length,
              hasCount: !isLoading,
              isLoading,
            },
          };
        }
      ),
    [rows, isLoading, context, descriptions]
  );

  return (
    <div
      data-test-subj={AI_AGENT_TILES_TEST_ID}
      css={css`
        display: grid;
        gap: ${euiTheme.size.s};
        grid-template-columns: repeat(auto-fit, minmax(12rem, 1fr));
      `}
    >
      {cards.map(({ tileId, card }) => {
        const tone = TILE_TONE[tileId];
        const hasRisk = card.hasCount && card.value > 0;
        const tinted =
          tone === 'danger'
            ? {
                background: euiTheme.colors.backgroundLightDanger,
                text: euiTheme.colors.textDanger,
                edge: euiTheme.colors.danger,
              }
            : {
                background: euiTheme.colors.backgroundLightWarning,
                text: euiTheme.colors.textWarning,
                edge: euiTheme.colors.warning,
              };
        return (
          <div
            key={tileId}
            css={[
              { minInlineSize: 0 },
              hasRisk && {
                borderRadius: euiTheme.border.radius.medium,
                boxShadow: `inset 0 ${euiTheme.size.xs} 0 ${tinted.edge}`,
                [`[data-test-subj="eaFaceliftSignalCard-${tileId}"]`]: {
                  backgroundColor: tinted.background,
                },
                '[data-test-subj="eaFaceliftSignalCardValue"]': { color: tinted.text },
              },
            ]}
            data-tone={hasRisk ? tone : 'none'}
          >
            <SignalCard
              card={card}
              selected={activeTile === tileId}
              timeRange="7d"
              onToggle={() => onToggleTile(tileId)}
            />
          </div>
        );
      })}
    </div>
  );
};

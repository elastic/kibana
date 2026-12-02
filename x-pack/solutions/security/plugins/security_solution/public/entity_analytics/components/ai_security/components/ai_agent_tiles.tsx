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
  TILE_APPROVAL_DESCRIPTION,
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

/** Only the number of Suspicious activity takes a colour when it is above zero. The others stay neutral. */
const DANGER_TILES: ReadonlySet<AiAgentTileId> = new Set<AiAgentTileId>(['suspiciousActivity']);

export interface AiAgentTilesProps {
  readonly rows: readonly AgentInventoryRow[];
  readonly isLoading: boolean;
  readonly context: TileContext;
  readonly activeTile: AiAgentTileId | null;
  readonly onToggleTile: (tileId: AiAgentTileId) => void;
  /** The tiles to show. A tile that needs Entity Store is left out where the store isn't installed. */
  readonly tileIds?: readonly AiAgentTileId[];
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
  tileIds = AI_AGENT_TILE_IDS,
}: AiAgentTilesProps) => {
  const { euiTheme } = useEuiTheme();
  const cards = useMemo(
    () =>
      tileIds.map((tileId): { tileId: AiAgentTileId; card: SignalCardData<AiAgentTileId> } => {
        const { title } = TILE_TEXT[tileId];
        const description =
          descriptions?.[tileId] ??
          (tileId === 'unsanctioned' && context.approvedLists
            ? TILE_APPROVAL_DESCRIPTION
            : TILE_TEXT[tileId].description);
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
      }),
    [rows, isLoading, context, descriptions, tileIds]
  );

  return (
    <div
      data-test-subj={AI_AGENT_TILES_TEST_ID}
      css={css`
        display: grid;
        gap: ${euiTheme.size.s};
        grid-template-columns: repeat(auto-fill, minmax(12rem, 1fr));
      `}
    >
      {cards.map(({ tileId, card }) => {
        const isDanger = DANGER_TILES.has(tileId) && card.hasCount && card.value > 0;
        return (
          <div
            key={tileId}
            css={[
              { minInlineSize: 0 },
              isDanger && {
                '[data-test-subj="eaFaceliftSignalCardValue"]': {
                  color: euiTheme.colors.textDanger,
                },
              },
            ]}
            data-tone={isDanger ? 'danger' : 'none'}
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

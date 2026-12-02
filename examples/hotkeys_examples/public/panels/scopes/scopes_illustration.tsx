/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import React from 'react';
import { useEuiTheme, useGeneratedHtmlId } from '@elastic/eui';
import { GLOBAL_HOTKEY_KEYS } from '../../constants';
import { formatKeys } from '../../utils/format_keys';
import { LAYER_RECTS, VIEWBOX } from './scopes_geometry';
import {
  LIST_ITEMS,
  MOMENTS,
  SCOPE_NAMES,
  SCOPE_ORDER,
  getActiveScopes,
  getScope,
  type ScopeId,
} from './scopes_data';

/** What each box is called, and the hotkey that lives in it. */
const LAYER_LABELS: Record<ScopeId, { title: string; keys: string }> = {
  global: { title: 'GLOBAL · Kibana', keys: formatKeys(GLOBAL_HOTKEY_KEYS) },
  app: { title: 'APP · Discover', keys: formatKeys('Mod+S') },
  context: { title: 'CONTEXT · Notes flyout', keys: formatKeys('Escape') },
  focus: { title: 'FOCUS · Results list', keys: 'J / K' },
};

const TIMELINE_Y = 438;
const CELL_WIDTH = 140;
const CELL_GAP = 11;

const CHIP_CHAR_WIDTH = 7.4;
const chipWidth = (text: string) => Math.round(text.length * CHIP_CHAR_WIDTH + 20);

export interface ScopesIllustrationProps {
  selected: ScopeId;
  /** While the flyout is closed it is drawn faded, and the list in it is not drawn. */
  notesOpen: boolean;
  /** The highlighted row of the list. */
  activeItem: number;
}

/**
 * Explains the scopes by drawing them. The boxes nest the way the things that own a hotkey do: Kibana
 * owns the global ones, an app the app ones, a component the context ones, and the list inside it has
 * the focus. The timeline under them shows when the selected hotkey can fire during one visit.
 *
 * What is active is the selected box and every box around it, since going deeper never switches an
 * outer scope off. Those boxes are drawn in their colour, and the selected one has a thicker outline.
 * The boxes inside it are grey: they are not active until focus moves in.
 *
 * It only draws. The elements that take focus and clicks are laid over it by `LayerHitAreas`.
 */
export const ScopesIllustration = ({
  selected,
  notesOpen,
  activeItem,
}: ScopesIllustrationProps) => {
  const { euiTheme } = useEuiTheme();
  const { colors } = euiTheme;
  const titleId = useGeneratedHtmlId({ prefix: 'hotkeysScopesTitle' });
  const descId = useGeneratedHtmlId({ prefix: 'hotkeysScopesDesc' });

  const tone: Record<ScopeId, { stroke: string; fill: string; text: string; plain: string }> = {
    global: {
      stroke: colors.primary,
      fill: colors.backgroundLightPrimary,
      text: colors.textPrimary,
      plain: colors.backgroundBaseSubdued,
    },
    app: {
      stroke: colors.accent,
      fill: colors.backgroundLightAccent,
      text: colors.textAccent,
      plain: colors.backgroundBasePlain,
    },
    context: {
      stroke: colors.success,
      fill: colors.backgroundLightSuccess,
      text: colors.textSuccess,
      plain: colors.backgroundBaseSubdued,
    },
    focus: {
      stroke: colors.warning,
      fill: colors.backgroundLightWarning,
      text: colors.textWarning,
      plain: colors.backgroundBasePlain,
    },
  };

  const info = getScope(selected);
  const activeIds = getActiveScopes(selected);
  const selectedTone = tone[selected];
  const font = euiTheme.font.family;
  const mono = euiTheme.font.familyCode;
  const { app, focus, context } = LAYER_RECTS;
  const isClosedFlyout = (id: ScopeId) => !notesOpen && id === 'context';

  return (
    <svg
      viewBox={`0 0 ${VIEWBOX.width} ${VIEWBOX.height}`}
      width="100%"
      style={{ maxWidth: VIEWBOX.width, display: 'block' }}
      role="img"
      aria-labelledby={`${titleId} ${descId}`}
      data-test-subj="hotkeysExamplesScopesIllustration"
    >
      <title id={titleId}>Where each hotkey scope lives in Kibana</title>
      <desc id={descId}>
        Kibana contains an app, which contains a notes flyout, which contains a results list. Global
        hotkeys belong to Kibana, app hotkeys to the app, context hotkeys to the flyout, and focus
        hotkeys to the list. The selected scope and every scope around it are active. Active now:{' '}
        {activeIds.map((id) => SCOPE_NAMES[id]).join(', ')}. {info.title}.
      </desc>

      {SCOPE_ORDER.filter((id) => notesOpen || id !== 'focus').map((id) => {
        const rect = LAYER_RECTS[id];
        const { title, keys } = LAYER_LABELS[id];
        const isSelected = id === selected;
        const isActive = activeIds.includes(id);
        const { stroke, fill, text, plain } = tone[id];
        const width = chipWidth(keys);
        const chipX = rect.x + rect.width - 14 - width;
        const barY = rect.y + 10;

        return (
          <g
            key={id}
            opacity={isClosedFlyout(id) ? 0.45 : 1}
            pointerEvents="none"
            data-test-subj={`hotkeysExamplesScopeLayer-${id}`}
            data-active={isActive}
          >
            <rect
              x={rect.x}
              y={rect.y}
              width={rect.width}
              height={rect.height}
              rx={12}
              fill={isActive ? fill : plain}
              stroke={isActive ? stroke : colors.borderBasePlain}
              strokeWidth={isSelected ? 3 : isActive ? 2 : 1.5}
              strokeDasharray={id === 'focus' || isClosedFlyout(id) ? '6 4' : undefined}
            />
            <text
              x={rect.x + 16}
              y={barY + 16}
              fontFamily={font}
              fontSize={12}
              fontWeight={700}
              letterSpacing={0.6}
              fill={isActive ? text : colors.textSubdued}
            >
              {title}
            </text>
            <rect
              x={chipX}
              y={barY}
              width={width}
              height={24}
              rx={12}
              fill={isActive ? colors.backgroundBasePlain : 'none'}
              stroke={isActive ? stroke : colors.borderBasePlain}
              strokeWidth={1.5}
            />
            <text
              x={chipX + width / 2}
              y={barY + 16}
              textAnchor="middle"
              fontFamily={mono}
              fontSize={12}
              fill={isActive ? text : colors.textSubdued}
            >
              {keys}
            </text>
          </g>
        );
      })}

      {/* The app's content, and the items in the list: scenery. */}
      <g pointerEvents="none">
        <text
          x={app.x + 20}
          y={app.y + 78}
          fontFamily={font}
          fontSize={12}
          fill={colors.textSubdued}
        >
          Main content
        </text>
        {[300, 260, 280, 220].map((width, index) => (
          <rect
            key={width}
            x={app.x + 20}
            y={app.y + 94 + index * 26}
            width={width}
            height={14}
            rx={7}
            fill={colors.lightShade}
          />
        ))}
      </g>
      {!notesOpen && (
        <text
          x={context.x + context.width / 2}
          y={context.y + context.height / 2}
          textAnchor="middle"
          fontFamily={font}
          fontSize={12}
          fill={colors.textSubdued}
          pointerEvents="none"
        >
          Select to open
        </text>
      )}
      {notesOpen && (
        <g pointerEvents="none">
          {LIST_ITEMS.map((item, index) => (
            <g key={item}>
              <rect
                x={focus.x + 16}
                y={focus.y + 44 + index * 36}
                width={focus.width - 32}
                height={30}
                rx={6}
                fill={index === activeItem ? colors.lightShade : 'none'}
                stroke={index === activeItem ? colors.warning : colors.borderBasePlain}
                strokeWidth={index === activeItem ? 2 : 1}
              />
              <text
                x={focus.x + 30}
                y={focus.y + 63 + index * 36}
                fontFamily={font}
                fontSize={12}
                fill={colors.textParagraph}
              >
                {item}
              </text>
            </g>
          ))}
        </g>
      )}

      {/* The timeline: when the selected hotkey can fire. */}
      <g pointerEvents="none">
        <text
          x={8}
          y={TIMELINE_Y}
          fontFamily={font}
          fontSize={12}
          fontWeight={700}
          letterSpacing={0.6}
          fill={colors.textSubdued}
        >
          WHEN THE SELECTED HOTKEY CAN FIRE
        </text>
        {MOMENTS.map((moment, index) => {
          const x = 8 + index * (CELL_WIDTH + CELL_GAP);
          const isActive = info.activeAt[index];
          return (
            <g key={`${moment}-${index}`}>
              <rect
                x={x}
                y={TIMELINE_Y + 14}
                width={CELL_WIDTH}
                height={34}
                rx={8}
                fill={colors.backgroundBaseSubdued}
                stroke={colors.borderBasePlain}
              />
              {isActive && (
                <rect
                  x={x}
                  y={TIMELINE_Y + 14}
                  width={CELL_WIDTH}
                  height={34}
                  rx={8}
                  fill={selectedTone.fill}
                  stroke={selectedTone.stroke}
                  strokeWidth={2}
                  strokeDasharray={info.needsFocus ? '6 4' : undefined}
                />
              )}
              <text
                x={x + CELL_WIDTH / 2}
                y={TIMELINE_Y + 36}
                textAnchor="middle"
                fontFamily={font}
                fontSize={12}
                fontWeight={isActive ? 700 : 400}
                fill={isActive ? selectedTone.text : colors.textSubdued}
              >
                {isActive ? (info.needsFocus ? 'While focused' : 'Active') : 'Off'}
              </text>
              <text
                x={x + CELL_WIDTH / 2}
                y={TIMELINE_Y + 68}
                textAnchor="middle"
                fontFamily={font}
                fontSize={12}
                fill={colors.textParagraph}
              >
                {moment}
              </text>
            </g>
          );
        })}
      </g>
    </svg>
  );
};

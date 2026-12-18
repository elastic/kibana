/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

import { css } from '@emotion/react';
import { euiFontSizeFromScale, euiLineHeightFromBaseline, euiScrollBarStyles } from '@elastic/eui';
import type { UseEuiTheme } from '@elastic/eui';

const CONTAINER_HEIGHT = 500;

export const panelContainerStyles = ({ euiTheme }: UseEuiTheme) => {
  const root = css`
    display: flex;
    flex-direction: column;
    /* min height fits ~1.5 presets, nav items and footer */
    min-block-size: calc(${euiTheme.size.base} * 14);
    max-block-size: min(${CONTAINER_HEIGHT}px, 50vh);
    inline-size: ${euiTheme.components.forms.maxWidth}px;
    max-inline-size: 100%;
  `;

  return { root };
};

export const panelHeaderStyles = ({ euiTheme }: UseEuiTheme) => {
  const root = css`
    display: flex;
    align-items: center;
    flex-shrink: 0;
    min-block-size: ${euiTheme.size.xxl};
  `;

  return { root };
};

export const subPanelHeadingStyles = ({ euiTheme }: UseEuiTheme) => {
  const root = css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.s};
    min-inline-size: 100%;
    min-block-size: ${euiTheme.size.xxl};
    padding-inline: ${euiTheme.size.base};
    color: ${euiTheme.colors.textHeading};
    font-size: ${euiFontSizeFromScale('s', euiTheme)};
    line-height: ${euiLineHeightFromBaseline('s', euiTheme)};
    font-weight: ${euiTheme.font.weight.semiBold};
  `;
  const button = css`
    appearance: none;
    cursor: pointer;
    outline-offset: -${euiTheme.focus.width};

    &:where(a, button):not(:disabled) {
      &:hover,
      &:focus-visible {
        text-decoration: underline;
      }

      &:focus-visible {
        background-color: ${euiTheme.focus.backgroundColor};
      }
    }
  `;

  return { root, button };
};

export const panelBodyStyles = (euiThemeContext: UseEuiTheme) => {
  const { euiTheme } = euiThemeContext;
  const root = css`
    flex-grow: 1;
    overflow-block: auto;
    ${euiScrollBarStyles(euiThemeContext)}

    &:not(:first-child) {
      border-block-start: ${euiTheme.border.thin};
    }
  `;
  // opt-in: turn the body into a flex column whose single child can fill the available height
  const fill = css`
    display: flex;
    flex-direction: column;
    min-block-size: 0;
  `;

  return { root, fill };
};

export const panelBodySectionStyles = ({ euiTheme }: UseEuiTheme) => {
  const root = null;

  return { root };
};

export const panelListItemStyles = ({ euiTheme }: UseEuiTheme) => {
  // Grid rather than flex, so the main button fills the row even when wrapped in a
  // tooltip anchor (see `disabledReason`), and the extra actions keep their own width.
  const root = css`
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    min-block-size: ${euiTheme.size.xl};
    padding-inline: ${euiTheme.size.xs};
    border-radius: ${euiTheme.border.radius.medium};
    --kbnDateRangePickerRowActionsDisplay: none;

    &:hover,
    &:focus-within {
      --kbnDateRangePickerRowActionsDisplay: flex;
    }
  `;
  const rootInteractive = css`
    &:hover,
    &:focus-within {
      background-color: ${euiTheme.focus.backgroundColor};
    }
  `;
  const rootDisabled = css`
    cursor: not-allowed;
  `;
  const button = css`
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${euiTheme.size.s};
    inline-size: 100%;
    padding: ${euiTheme.size.xs} ${euiTheme.size.xs};
    font-size: ${euiFontSizeFromScale('s', euiTheme)};
    line-height: ${euiLineHeightFromBaseline('s', euiTheme)};
    font-weight: ${euiTheme.font.weight.regular};
    color: ${euiTheme.colors.textParagraph};
    cursor: pointer;
    outline-offset: -${euiTheme.focus.width};
  `;
  const buttonDisabled = css`
    color: ${euiTheme.colors.textDisabled};
    cursor: not-allowed;
  `;
  const suffix = css`
    font-family: ${euiTheme.font.familyCode};
    font-size: ${euiFontSizeFromScale('xs', euiTheme)};
    line-height: 1;
    font-weight: ${euiTheme.font.weight.regular};
    color: ${euiTheme.colors.textSubdued};
  `;
  const suffixDisabled = css`
    color: ${euiTheme.colors.textDisabled};
  `;
  const extraActions = css`
    display: var(--kbnDateRangePickerRowActionsDisplay);
  `;

  return {
    root,
    rootInteractive,
    rootDisabled,
    button,
    buttonDisabled,
    suffix,
    suffixDisabled,
    extraActions,
  };
};

export const panelNavItemStyles = ({ euiTheme }: UseEuiTheme) => {
  const root = css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${euiTheme.size.s};
    min-block-size: ${euiTheme.size.xl};
    padding-inline: ${euiTheme.size.xs};
    border-radius: ${euiTheme.border.radius.medium};

    &:hover,
    &:focus-within {
      background-color: ${euiTheme.focus.backgroundColor};
    }
  `;
  const button = css`
    appearance: none;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${euiTheme.size.s};
    flex-grow: 1;
    padding: ${euiTheme.size.xs};
    font-size: ${euiFontSizeFromScale('s', euiTheme)};
    line-height: ${euiLineHeightFromBaseline('s', euiTheme)};
    font-weight: ${euiTheme.font.weight.regular};
    color: ${euiTheme.colors.textParagraph};
    cursor: pointer;
    outline-offset: -${euiTheme.focus.width};
  `;
  const label = css`
    display: flex;
    align-items: center;
    justify-content: flex-start;
    gap: ${euiTheme.size.s};
  `;
  const end = css`
    display: flex;
    align-items: center;
    gap: ${euiTheme.size.m};
  `;

  return { root, button, label, end };
};

export const panelFooterStyles = ({ euiTheme }: UseEuiTheme) => {
  const root = css`
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: ${euiTheme.size.s};
    flex-shrink: 0;
    margin-block-start: auto;
    min-block-size: ${euiTheme.size.xxl};
    padding-block: ${euiTheme.size.s};
    padding-inline: ${euiTheme.size.base};

    &:not(:first-child) {
      border-block-start: ${euiTheme.border.thin};
    }
  `;
  const content = css`
    display: flex;
    flex-grow: 1;
    align-items: center;
    gap: ${euiTheme.size.s};
  `;
  const primaryAction = css`
    flex-shrink: 0;
    margin-inline-start: auto;
    justify-self: flex-end;
  `;

  return { root, content, primaryAction };
};

// Utils

export const panelSpacingStyles = ({ euiTheme }: UseEuiTheme) => {
  const block = css`
    padding-block: ${euiTheme.size.s};
  `;
  const inline = css`
    padding-inline: ${euiTheme.size.s};
  `;
  const both = css`
    ${block}
    ${inline}
  `;
  const none = null;

  return { block, inline, both, none };
};

export const panelDividerStyles = ({ euiTheme }: UseEuiTheme) => {
  const root = css`
    margin-inline: ${euiTheme.size.s};
    border: none;
    border-block-start: ${euiTheme.border.thin};
  `;

  return { root };
};

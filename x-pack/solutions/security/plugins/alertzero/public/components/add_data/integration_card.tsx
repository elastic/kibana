/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import type { MouseEvent } from 'react';
import { EuiAvatar, EuiText, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import * as i18n from './translations';

const ICON_SIZE = 32;
const IMAGE_SIZE = 20;

interface IntegrationIconProps {
  title: string;
  iconUrl?: string;
}

/** The package's Fleet icon in a 32px circle, or the title's initials when it has none. */
export const IntegrationIcon: React.FC<IntegrationIconProps> = ({ title, iconUrl }) => {
  const { euiTheme } = useEuiTheme();
  const [failed, setFailed] = useState(false);

  if (!iconUrl || failed) {
    return <EuiAvatar name={title} size="m" type="space" color="subdued" aria-hidden />;
  }

  return (
    <span
      aria-hidden
      css={css`
        display: inline-flex;
        flex-shrink: 0;
        align-items: center;
        justify-content: center;
        width: ${ICON_SIZE}px;
        height: ${ICON_SIZE}px;
        border-radius: 50%;
        border: ${euiTheme.border.thin};
        background-color: ${euiTheme.colors.backgroundBasePlain};
      `}
    >
      <img
        src={iconUrl}
        alt=""
        width={IMAGE_SIZE}
        height={IMAGE_SIZE}
        onError={() => setFailed(true)}
        css={css`
          object-fit: contain;
        `}
      />
    </span>
  );
};

interface NavigationProps {
  href: string;
  onNavigate: (href: string) => void;
}

const navigateOnClick =
  (href: string, onNavigate: (url: string) => void) =>
  (event: MouseEvent<HTMLElement>): void => {
    // Let modified clicks open a new tab through the native link.
    if (event.metaKey || event.ctrlKey || event.shiftKey || event.button !== 0) {
      return;
    }
    event.preventDefault();
    onNavigate(href);
  };

interface IntegrationCardProps extends NavigationProps {
  name: string;
  title: string;
  description?: string;
  iconUrl?: string;
}

/** Card geometry from the design: 12px padding and radius, a 16px gap after the icon. */
const CARD_PADDING_PX = 12;
const CARD_RADIUS_PX = 12;
const CARD_ICON_GAP_PX = 16;
const TILE_ICON_GAP_PX = 24;
const TILE_HEIGHT_PX = 96;

const useCardCss = () => {
  const { euiTheme } = useEuiTheme();
  return css`
    display: flex;
    box-sizing: border-box;
    width: 100%;
    padding: ${CARD_PADDING_PX}px;
    border: none;
    /* An inset border keeps the 12px padding and the card's 88px height exact. */
    box-shadow: inset 0 0 0 ${euiTheme.border.width.thin} ${euiTheme.colors.borderBaseSubdued};
    border-radius: ${CARD_RADIUS_PX}px;
    background: ${euiTheme.colors.backgroundBasePlain};
    color: ${euiTheme.colors.text};
    text-decoration: none;
    cursor: pointer;
    &:hover,
    &:focus {
      text-decoration: none;
      box-shadow: inset 0 0 0 ${euiTheme.border.width.thin} ${euiTheme.colors.borderBasePlain};
    }
    &:focus-visible {
      outline: ${euiTheme.focus.width} solid ${euiTheme.colors.primary};
      outline-offset: -${euiTheme.focus.width};
    }
  `;
};

const useTitleCss = () => {
  const { euiTheme } = useEuiTheme();
  return css`
    margin: 0;
    font-size: ${euiTheme.font.scale.s * euiTheme.base}px;
    line-height: ${euiTheme.size.base};
    font-weight: ${euiTheme.font.weight.bold};
    color: ${euiTheme.colors.textHeading};
  `;
};

/** A clickable catalog card that opens the integration's page in Fleet. */
export const IntegrationCard: React.FC<IntegrationCardProps> = ({
  name,
  title,
  description,
  iconUrl,
  href,
  onNavigate,
}) => {
  const { euiTheme } = useEuiTheme();
  const cardCss = useCardCss();
  const titleCss = useTitleCss();
  return (
    <a
      href={href}
      onClick={navigateOnClick(href, onNavigate)}
      css={[
        cardCss,
        css`
          align-items: flex-start;
          gap: ${CARD_ICON_GAP_PX}px;
        `,
      ]}
      data-test-subj={`alertZeroAddDataCard-${name}`}
    >
      <IntegrationIcon title={title} iconUrl={iconUrl} />
      <span
        css={css`
          display: flex;
          flex-direction: column;
          gap: ${euiTheme.size.s};
          min-width: 0;
        `}
      >
        <span
          title={title}
          css={[
            titleCss,
            css`
              overflow: hidden;
              text-overflow: ellipsis;
              white-space: nowrap;
            `,
          ]}
        >
          {title}
        </span>
        {description && (
          <EuiText
            size="s"
            component="span"
            css={css`
              display: -webkit-box;
              -webkit-line-clamp: 2;
              -webkit-box-orient: vertical;
              overflow: hidden;
            `}
          >
            {description}
          </EuiText>
        )}
      </span>
    </a>
  );
};

const useTileCss = () => {
  const cardCss = useCardCss();
  return [
    cardCss,
    css`
      flex-direction: column;
      align-items: center;
      justify-content: flex-start;
      gap: ${TILE_ICON_GAP_PX}px;
      height: ${TILE_HEIGHT_PX}px;
      text-align: center;
    `,
  ];
};

const TileLabel: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  const titleCss = useTitleCss();
  return (
    <span
      css={[
        titleCss,
        css`
          max-width: 100%;
          overflow: hidden;
          text-overflow: ellipsis;
          white-space: nowrap;
        `,
      ]}
    >
      {children}
    </span>
  );
};

interface IntegrationTileProps extends NavigationProps {
  name: string;
  title: string;
  iconUrl?: string;
}

/** A small tile: the integration's icon over its name, centered. */
export const IntegrationTile: React.FC<IntegrationTileProps> = ({
  name,
  title,
  iconUrl,
  href,
  onNavigate,
}) => (
  <a
    href={href}
    title={title}
    onClick={navigateOnClick(href, onNavigate)}
    css={useTileCss()}
    data-test-subj={`alertZeroAddDataMoreTile-${name}`}
  >
    <IntegrationIcon title={title} iconUrl={iconUrl} />
    <TileLabel>{title}</TileLabel>
  </a>
);

/** The tile that opens the full Security category of the integrations catalog. */
export const BrowseAllTile: React.FC<NavigationProps> = ({ href, onNavigate }) => {
  const { euiTheme } = useEuiTheme();
  const tileCss = useTileCss();
  const { colors } = euiTheme;
  const dots = [
    colors.backgroundFilledSuccess,
    colors.backgroundFilledRisk,
    colors.backgroundFilledWarning,
    colors.backgroundFilledPrimary,
    colors.backgroundFilledAccent,
    colors.backgroundFilledDanger,
  ];
  return (
    <a
      href={href}
      aria-label={i18n.BROWSE_ALL_ARIA_LABEL}
      onClick={navigateOnClick(href, onNavigate)}
      css={tileCss}
      data-test-subj="alertZeroAddDataBrowseAll"
    >
      <span
        aria-hidden
        css={css`
          display: flex;
          align-items: center;
          justify-content: center;
          gap: ${euiTheme.size.xs};
          height: 32px;
        `}
      >
        {dots.map((color) => (
          <span
            key={color}
            css={css`
              width: 8px;
              height: 8px;
              border-radius: 2px;
              background-color: ${color};
            `}
          />
        ))}
      </span>
      <TileLabel>{i18n.BROWSE_ALL}</TileLabel>
    </a>
  );
};

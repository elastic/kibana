/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React from 'react';
import type { MouseEventHandler } from 'react';
import {
  EuiButtonIcon,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiSkeletonRectangle,
  EuiText,
  EuiToolTip,
  useEuiTheme,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { POSTURE_LEVELS } from './risk_posture_types';
import type { LevelCounts, PostureLevel } from './risk_posture_types';
import { LEVEL_LABEL } from './translations';
import { RISK_SEVERITY_COLOUR } from '../../../common/utils';

const COUNT_PLACEHOLDER = '–';

const LEGEND_ARIA_LABEL = i18n.translate(
  'xpack.securitySolution.entityAnalytics.overview.riskPosture.legend.ariaLabel',
  {
    defaultMessage: 'Risk levels shown in the chart',
  }
);

const getLegendLinkLabel = (level: PostureLevel): string =>
  i18n.translate('xpack.securitySolution.entityAnalytics.overview.riskPosture.legend.linkLabel', {
    defaultMessage: 'Show the {level} entities in All entities',
    values: { level: LEVEL_LABEL[level].toLocaleLowerCase(i18n.getLocale()) },
  });

interface LegendLink {
  href: string;
  onClick: MouseEventHandler;
}
interface RiskPostureLegendProps {
  levelCounts: LevelCounts | undefined;
  isLoadingCounts: boolean;
  selectedLevels: readonly PostureLevel[];
  onLevelToggle: (level: PostureLevel) => void;
  onLevelHighlight: (level: PostureLevel | null) => void;
  getLevelLinkProps: (level: PostureLevel) => LegendLink;
}

export const RiskPostureLegend: React.FC<RiskPostureLegendProps> = ({
  levelCounts,
  isLoadingCounts,
  selectedLevels,
  onLevelToggle,
  onLevelHighlight,
  getLevelLinkProps,
}) => {
  const { euiTheme } = useEuiTheme();

  const rowHighlight = euiTheme.colors.backgroundBaseInteractiveHover;
  const rowStyles = css`
    padding: 0 ${euiTheme.size.xs};
    border-radius: ${euiTheme.border.radius.inline};
    .riskPostureLegendLink {
      opacity: 0;
    }
    &:hover,
    &:focus-within {
      background-color: ${rowHighlight};
      box-shadow:
        0 -${euiTheme.size.xxs} 0 0 ${rowHighlight},
        0 ${euiTheme.size.xxs} 0 0 ${rowHighlight};
      .riskPostureLegendLink {
        opacity: 1;
      }
    }
  `;

  const renderCount = (count: number | undefined) => {
    if (count !== undefined) return count.toLocaleString();
    return isLoadingCounts ? (
      <EuiSkeletonRectangle width={24} height={16} borderRadius="s" />
    ) : (
      COUNT_PLACEHOLDER
    );
  };

  const renderRow = ({
    level,
    isSelected,
    count,
  }: {
    level: PostureLevel;
    isSelected: boolean;
    count: number | undefined;
  }) => {
    const { href, onClick } = getLevelLinkProps(level);
    const name = LEVEL_LABEL[level];
    const hiddenIcon = <EuiIcon type="eyeSlash" aria-hidden={true} size="s" />;

    return (
      <li key={level} data-test-subj={`riskPostureLegend-${level}`}>
        {/* The row only tells the chart which level to highlight: its controls are the button and the link. */}
        <div
          role="presentation"
          css={rowStyles}
          onMouseEnter={() => onLevelHighlight(level)}
          onMouseLeave={() => onLevelHighlight(null)}
          onFocus={() => onLevelHighlight(level)}
          onBlur={() => onLevelHighlight(null)}
        >
          <EuiFlexGroup gutterSize="s" alignItems="center" responsive={false}>
            <EuiFlexItem>
              <button
                type="button"
                onClick={() => onLevelToggle(level)}
                aria-pressed={isSelected}
                css={{
                  display: 'flex',
                  alignItems: 'center',
                  gap: euiTheme.size.s,
                  color: isSelected
                    ? euiTheme.colors.textParagraph
                    : euiTheme.colors.backgroundFilledText,
                  '&:hover': { textDecoration: 'underline' },
                }}
              >
                {isSelected ? (
                  <EuiIcon type="dot" color={RISK_SEVERITY_COLOUR[level]} aria-hidden={true} />
                ) : (
                  hiddenIcon
                )}
                {name}
              </button>
            </EuiFlexItem>
            <EuiFlexItem grow={false} className="riskPostureLegendLink">
              <EuiToolTip content={getLegendLinkLabel(level)} disableScreenReaderOutput>
                <EuiButtonIcon
                  iconType="listBullet"
                  size="xs"
                  color="text"
                  href={href}
                  onClick={onClick}
                  aria-label={getLegendLinkLabel(level)}
                />
              </EuiToolTip>
            </EuiFlexItem>
            <EuiFlexItem grow={false} css={{ minWidth: euiTheme.size.xl, textAlign: 'end' }}>
              <EuiText
                size="xs"
                color={isSelected ? undefined : 'subdued'}
                css={{ fontWeight: euiTheme.font.weight.semiBold }}
              >
                {renderCount(count)}
              </EuiText>
            </EuiFlexItem>
          </EuiFlexGroup>
        </div>
      </li>
    );
  };

  return (
    <ul aria-label={LEGEND_ARIA_LABEL} css={{ listStyle: 'none' }}>
      {POSTURE_LEVELS.map((level) =>
        renderRow({
          level,
          isSelected: selectedLevels.includes(level),
          count: levelCounts?.[level],
        })
      )}
    </ul>
  );
};

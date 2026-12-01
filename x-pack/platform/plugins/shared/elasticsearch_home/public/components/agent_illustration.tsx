/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useEffect, useRef } from 'react';
import { shade, transparentize, useEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';

// Dark artwork draws contact shadows at 2.4x the light-mode opacity.
const DARK_SHADOW_OPACITY_SCALE = 2.4;

const illustrationCss = css`
  display: block;
  max-width: 100%;
  height: auto;
  display: block;
  width: 560px;
  flex-shrink: 0;
  position: absolute;
  right: -60px;
  top: -30%;
  z-index: 10;
`;

export interface AgentIllustrationProps {
  className?: string;
  width?: number | string;
  height?: number | string;
}

/**
 * Isometric agent illustration. Scene colors come from the active EUI theme, so the
 * same drawing follows light and dark mode. The three scenes (search results, chat,
 * nearest neighbors) crossfade on a loop.
 */
export const AgentIllustration = ({
  className,
  width = '100%',
  height,
}: AgentIllustrationProps) => {
  const { euiTheme, colorMode } = useEuiTheme();
  const { colors } = euiTheme;
  const isDarkMode = colorMode === 'DARK';
  const svgRef = useRef<SVGSVGElement>(null);

  const shadowOpacity = (lightOpacity: number) =>
    isDarkMode ? Number((lightOpacity * DARK_SHADOW_OPACITY_SCALE).toFixed(3)) : lightOpacity;

  // Faces stay ordered lightest to darkest, so a few tokens still switch with
  // color mode. Outlines use the plain border; quieter rules use subdued, except
  // in dark mode where subdued matches the lit face.
  const palette = {
    ink: colors.borderBasePlain,
    faceLit: isDarkMode ? colors.backgroundLightText : colors.backgroundBasePlain,
    faceTop: isDarkMode ? colors.backgroundBaseFormsPrepend : colors.backgroundBaseSubdued,
    faceCard: colors.backgroundBaseDisabled,
    faceLight: isDarkMode ? colors.backgroundBaseHighlighted : colors.backgroundLightText,
    faceCardDark: isDarkMode
      ? colors.backgroundBaseHighlighted
      : colors.backgroundBaseFormsControlDisabled,
    faceMid: isDarkMode ? colors.backgroundBasePlain : colors.borderBaseProminent,
    lineMuted: isDarkMode ? colors.borderBasePlain : colors.borderBaseSubdued,
    dot: isDarkMode ? colors.borderBasePlain : colors.borderBaseSubdued,
    shadowFill: isDarkMode ? colors.backgroundBaseSubdued : colors.textParagraph,
    underside: isDarkMode ? colors.backgroundBaseRecessed : colors.textHeading,
    ground: transparentize(colors.shadow, isDarkMode ? 0.35 : 0.08),
    accentSoft: colors.backgroundLightAccent,
    primary: colors.primary,
    primaryShade: shade(colors.primary, 0.42),
    teal: colors.vis.euiColorVis0,
    tealShade: shade(colors.vis.euiColorVis0, 0.4),
    pink: colors.vis.euiColorVis4,
    orange: colors.backgroundFilledRisk,
    yellow: colors.warning,
  };

  const ariaLabel = i18n.translate(
    'xpack.elasticsearchHome.integratedHome.agentIllustration.ariaLabel',
    {
      defaultMessage: 'Agent connecting an application to Elasticsearch',
    }
  );

  useEffect(() => {
    const svg = svgRef.current;
    if (
      !svg ||
      typeof window.matchMedia !== 'function' ||
      typeof svg.pauseAnimations !== 'function'
    ) {
      return;
    }
    const media = window.matchMedia('(prefers-reduced-motion: reduce)');
    const sync = () => {
      if (media.matches) svg.pauseAnimations();
      else svg.unpauseAnimations();
    };
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      width={width}
      height={height}
      viewBox="0 0 480 400"
      fill="none"
      role="img"
      aria-label={ariaLabel}
      data-test-subj="elasticsearchHomeAgentIllustration"
      ref={svgRef}
      css={illustrationCss}
      className={className}
    >
      <polyline
        points="151.9,183.5 228.1,227.5"
        fill="none"
        stroke={palette.ink}
        strokeWidth="1"
        strokeDasharray="3 4"
        strokeLinecap="round"
        opacity=".8"
      >
        <animate
          end="44.5s"
          fill="freeze"
          attributeName="stroke-dashoffset"
          values="14;0"
          dur="1s"
          repeatCount="indefinite"
        />
      </polyline>
      <g>
        <polygon
          points="212.5,207.0 307.8,262.0 307.8,310.0 212.5,255.0"
          fill={palette.primary}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
          data-test-subj="elasticsearchHomeAgentIllustrationPlatform"
        />
        <polygon
          points="408.2,204.0 307.8,262.0 307.8,310.0 408.2,252.0"
          fill={palette.primaryShade}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        />
        <polygon
          points="313.0,149.0 408.2,204.0 307.8,262.0 212.5,207.0"
          fill={palette.faceLit}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        />
      </g>
      <polyline
        points="212.5,232.5 139.8,190.5"
        fill="none"
        stroke={palette.ink}
        strokeWidth="1"
        strokeDasharray="3 4"
        strokeLinecap="round"
        opacity=".8"
      >
        <animate
          end="44.5s"
          fill="freeze"
          attributeName="stroke-dashoffset"
          values="14;0"
          dur="1s"
          repeatCount="indefinite"
        />
      </polyline>
      <g>
        <polygon
          points="190.0,240.0 203.9,248.0 203.9,278.0 190.0,270.0"
          fill={palette.teal}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="190.0,240.0 203.9,248.0 203.9,278.0 190.0,270.0;190.0,248.0 203.9,256.0 203.9,278.0 190.0,270.0;190.0,248.0 203.9,256.0 203.9,278.0 190.0,270.0;190.0,228.0 203.9,236.0 203.9,278.0 190.0,270.0;190.0,228.0 203.9,236.0 203.9,278.0 190.0,270.0;190.0,240.0 203.9,248.0 203.9,278.0 190.0,270.0;190.0,240.0 203.9,248.0 203.9,278.0 190.0,270.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.40s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.teal};${palette.faceLight};${palette.faceLight};${palette.faceLight};${palette.faceLight};${palette.teal};${palette.teal}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.40s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="219.4,239.0 203.9,248.0 203.9,278.0 219.4,269.0"
          fill={palette.tealShade}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="219.4,239.0 203.9,248.0 203.9,278.0 219.4,269.0;219.4,247.0 203.9,256.0 203.9,278.0 219.4,269.0;219.4,247.0 203.9,256.0 203.9,278.0 219.4,269.0;219.4,227.0 203.9,236.0 203.9,278.0 219.4,269.0;219.4,227.0 203.9,236.0 203.9,278.0 219.4,269.0;219.4,239.0 203.9,248.0 203.9,278.0 219.4,269.0;219.4,239.0 203.9,248.0 203.9,278.0 219.4,269.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.40s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.tealShade};${palette.faceMid};${palette.faceMid};${palette.faceMid};${palette.faceMid};${palette.tealShade};${palette.tealShade}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.40s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="205.6,231.0 219.4,239.0 203.9,248.0 190.0,240.0"
          fill={palette.faceLit}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="205.6,231.0 219.4,239.0 203.9,248.0 190.0,240.0;205.6,239.0 219.4,247.0 203.9,256.0 190.0,248.0;205.6,239.0 219.4,247.0 203.9,256.0 190.0,248.0;205.6,219.0 219.4,227.0 203.9,236.0 190.0,228.0;205.6,219.0 219.4,227.0 203.9,236.0 190.0,228.0;205.6,231.0 219.4,239.0 203.9,248.0 190.0,240.0;205.6,231.0 219.4,239.0 203.9,248.0 190.0,240.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.40s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceLit};${palette.faceTop};${palette.faceTop};${palette.faceTop};${palette.faceTop};${palette.faceLit};${palette.faceLit}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.40s"
            repeatCount="indefinite"
          />
        </polygon>
      </g>
      <g>
        <polygon
          points="209.1,235.0 222.9,243.0 222.9,289.0 209.1,281.0"
          fill={palette.faceLight}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="209.1,235.0 222.9,243.0 222.9,289.0 209.1,281.0;209.1,243.0 222.9,251.0 222.9,289.0 209.1,281.0;209.1,243.0 222.9,251.0 222.9,289.0 209.1,281.0;209.1,257.0 222.9,265.0 222.9,289.0 209.1,281.0;209.1,257.0 222.9,265.0 222.9,289.0 209.1,281.0;209.1,235.0 222.9,243.0 222.9,289.0 209.1,281.0;209.1,235.0 222.9,243.0 222.9,289.0 209.1,281.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.32s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceLight};${palette.pink};${palette.pink};${palette.faceLight};${palette.faceLight};${palette.faceLight};${palette.faceLight}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.32s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="238.5,234.0 222.9,243.0 222.9,289.0 238.5,280.0"
          fill={palette.faceMid}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="238.5,234.0 222.9,243.0 222.9,289.0 238.5,280.0;238.5,242.0 222.9,251.0 222.9,289.0 238.5,280.0;238.5,242.0 222.9,251.0 222.9,289.0 238.5,280.0;238.5,256.0 222.9,265.0 222.9,289.0 238.5,280.0;238.5,256.0 222.9,265.0 222.9,289.0 238.5,280.0;238.5,234.0 222.9,243.0 222.9,289.0 238.5,280.0;238.5,234.0 222.9,243.0 222.9,289.0 238.5,280.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.32s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceMid};${palette.shadowFill};${palette.shadowFill};${palette.faceMid};${palette.faceMid};${palette.faceMid};${palette.faceMid}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.32s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="224.6,226.0 238.5,234.0 222.9,243.0 209.1,235.0"
          fill={palette.faceTop}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="224.6,226.0 238.5,234.0 222.9,243.0 209.1,235.0;224.6,234.0 238.5,242.0 222.9,251.0 209.1,243.0;224.6,234.0 238.5,242.0 222.9,251.0 209.1,243.0;224.6,248.0 238.5,256.0 222.9,265.0 209.1,257.0;224.6,248.0 238.5,256.0 222.9,265.0 209.1,257.0;224.6,226.0 238.5,234.0 222.9,243.0 209.1,235.0;224.6,226.0 238.5,234.0 222.9,243.0 209.1,235.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.32s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceTop};${palette.faceLit};${palette.faceLit};${palette.faceTop};${palette.faceTop};${palette.faceTop};${palette.faceTop}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.32s"
            repeatCount="indefinite"
          />
        </polygon>
      </g>
      <g>
        <polygon
          points="228.1,274.0 242.0,282.0 242.0,300.0 228.1,292.0"
          fill={palette.faceLight}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="228.1,274.0 242.0,282.0 242.0,300.0 228.1,292.0;228.1,264.0 242.0,272.0 242.0,300.0 228.1,292.0;228.1,264.0 242.0,272.0 242.0,300.0 228.1,292.0;228.1,242.0 242.0,250.0 242.0,300.0 228.1,292.0;228.1,242.0 242.0,250.0 242.0,300.0 228.1,292.0;228.1,274.0 242.0,282.0 242.0,300.0 228.1,292.0;228.1,274.0 242.0,282.0 242.0,300.0 228.1,292.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.24s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceLight};${palette.faceLight};${palette.faceLight};${palette.orange};${palette.orange};${palette.faceLight};${palette.faceLight}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.24s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="257.5,273.0 242.0,282.0 242.0,300.0 257.5,291.0"
          fill={palette.faceMid}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="257.5,273.0 242.0,282.0 242.0,300.0 257.5,291.0;257.5,263.0 242.0,272.0 242.0,300.0 257.5,291.0;257.5,263.0 242.0,272.0 242.0,300.0 257.5,291.0;257.5,241.0 242.0,250.0 242.0,300.0 257.5,291.0;257.5,241.0 242.0,250.0 242.0,300.0 257.5,291.0;257.5,273.0 242.0,282.0 242.0,300.0 257.5,291.0;257.5,273.0 242.0,282.0 242.0,300.0 257.5,291.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.24s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceMid};${palette.faceMid};${palette.faceMid};${palette.shadowFill};${palette.shadowFill};${palette.faceMid};${palette.faceMid}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.24s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="243.7,265.0 257.5,273.0 242.0,282.0 228.1,274.0"
          fill={palette.faceTop}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="243.7,265.0 257.5,273.0 242.0,282.0 228.1,274.0;243.7,255.0 257.5,263.0 242.0,272.0 228.1,264.0;243.7,255.0 257.5,263.0 242.0,272.0 228.1,264.0;243.7,233.0 257.5,241.0 242.0,250.0 228.1,242.0;243.7,233.0 257.5,241.0 242.0,250.0 228.1,242.0;243.7,265.0 257.5,273.0 242.0,282.0 228.1,274.0;243.7,265.0 257.5,273.0 242.0,282.0 228.1,274.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.24s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceTop};${palette.faceTop};${palette.faceTop};${palette.faceLit};${palette.faceLit};${palette.faceTop};${palette.faceTop}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.24s"
            repeatCount="indefinite"
          />
        </polygon>
      </g>
      <g>
        <polygon
          points="247.2,267.0 261.0,275.0 261.0,311.0 247.2,303.0"
          fill={palette.faceLight}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="247.2,267.0 261.0,275.0 261.0,311.0 247.2,303.0;247.2,255.0 261.0,263.0 261.0,311.0 247.2,303.0;247.2,255.0 261.0,263.0 261.0,311.0 247.2,303.0;247.2,273.0 261.0,281.0 261.0,311.0 247.2,303.0;247.2,273.0 261.0,281.0 261.0,311.0 247.2,303.0;247.2,267.0 261.0,275.0 261.0,311.0 247.2,303.0;247.2,267.0 261.0,275.0 261.0,311.0 247.2,303.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.16s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceLight};${palette.teal};${palette.teal};${palette.faceLight};${palette.faceLight};${palette.faceLight};${palette.faceLight}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.16s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="276.6,266.0 261.0,275.0 261.0,311.0 276.6,302.0"
          fill={palette.faceMid}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="276.6,266.0 261.0,275.0 261.0,311.0 276.6,302.0;276.6,254.0 261.0,263.0 261.0,311.0 276.6,302.0;276.6,254.0 261.0,263.0 261.0,311.0 276.6,302.0;276.6,272.0 261.0,281.0 261.0,311.0 276.6,302.0;276.6,272.0 261.0,281.0 261.0,311.0 276.6,302.0;276.6,266.0 261.0,275.0 261.0,311.0 276.6,302.0;276.6,266.0 261.0,275.0 261.0,311.0 276.6,302.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.16s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceMid};${palette.tealShade};${palette.tealShade};${palette.faceMid};${palette.faceMid};${palette.faceMid};${palette.faceMid}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.16s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="262.7,258.0 276.6,266.0 261.0,275.0 247.2,267.0"
          fill={palette.faceTop}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="262.7,258.0 276.6,266.0 261.0,275.0 247.2,267.0;262.7,246.0 276.6,254.0 261.0,263.0 247.2,255.0;262.7,246.0 276.6,254.0 261.0,263.0 247.2,255.0;262.7,264.0 276.6,272.0 261.0,281.0 247.2,273.0;262.7,264.0 276.6,272.0 261.0,281.0 247.2,273.0;262.7,258.0 276.6,266.0 261.0,275.0 247.2,267.0;262.7,258.0 276.6,266.0 261.0,275.0 247.2,267.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.16s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceTop};${palette.faceLit};${palette.faceLit};${palette.faceTop};${palette.faceTop};${palette.faceTop};${palette.faceTop}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.16s"
            repeatCount="indefinite"
          />
        </polygon>
      </g>
      <g>
        <polygon
          points="266.2,262.0 280.1,270.0 280.1,322.0 266.2,314.0"
          fill={palette.pink}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="266.2,262.0 280.1,270.0 280.1,322.0 266.2,314.0;266.2,282.0 280.1,290.0 280.1,322.0 266.2,314.0;266.2,282.0 280.1,290.0 280.1,322.0 266.2,314.0;266.2,294.0 280.1,302.0 280.1,322.0 266.2,314.0;266.2,294.0 280.1,302.0 280.1,322.0 266.2,314.0;266.2,262.0 280.1,270.0 280.1,322.0 266.2,314.0;266.2,262.0 280.1,270.0 280.1,322.0 266.2,314.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.08s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.pink};${palette.faceLight};${palette.faceLight};${palette.faceLight};${palette.faceLight};${palette.pink};${palette.pink}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.08s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="295.7,261.0 280.1,270.0 280.1,322.0 295.7,313.0"
          fill={palette.shadowFill}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="295.7,261.0 280.1,270.0 280.1,322.0 295.7,313.0;295.7,281.0 280.1,290.0 280.1,322.0 295.7,313.0;295.7,281.0 280.1,290.0 280.1,322.0 295.7,313.0;295.7,293.0 280.1,302.0 280.1,322.0 295.7,313.0;295.7,293.0 280.1,302.0 280.1,322.0 295.7,313.0;295.7,261.0 280.1,270.0 280.1,322.0 295.7,313.0;295.7,261.0 280.1,270.0 280.1,322.0 295.7,313.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.08s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.shadowFill};${palette.faceMid};${palette.faceMid};${palette.faceMid};${palette.faceMid};${palette.shadowFill};${palette.shadowFill}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.08s"
            repeatCount="indefinite"
          />
        </polygon>
        <polygon
          points="281.8,253.0 295.7,261.0 280.1,270.0 266.2,262.0"
          fill={palette.faceLit}
          stroke={palette.ink}
          strokeWidth="1"
          strokeLinejoin="round"
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="points"
            values="281.8,253.0 295.7,261.0 280.1,270.0 266.2,262.0;281.8,273.0 295.7,281.0 280.1,290.0 266.2,282.0;281.8,273.0 295.7,281.0 280.1,290.0 266.2,282.0;281.8,285.0 295.7,293.0 280.1,302.0 266.2,294.0;281.8,285.0 295.7,293.0 280.1,302.0 266.2,294.0;281.8,253.0 295.7,261.0 280.1,270.0 266.2,262.0;281.8,253.0 295.7,261.0 280.1,270.0 266.2,262.0"
            keyTimes="0;.05;.333;.383;.667;.717;1"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
            dur="9s"
            begin="-7.08s"
            repeatCount="indefinite"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill"
            values={`${palette.faceLit};${palette.faceTop};${palette.faceTop};${palette.faceTop};${palette.faceTop};${palette.faceLit};${palette.faceLit}`}
            keyTimes="0;.05;.333;.383;.667;.717;1"
            dur="9s"
            begin="-7.08s"
            repeatCount="indefinite"
          />
        </polygon>
      </g>
      <polygon points="101.7,151.0 177.9,195.0 113.8,232.0 37.6,188.0" fill={palette.ground} />
      <g>
        <g>
          <polygon
            points="37.6,159.0 113.8,203.0 113.8,208.0 37.6,164.0"
            fill={palette.shadowFill}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="177.9,166.0 113.8,203.0 113.8,208.0 177.9,171.0"
            fill={palette.underside}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="101.7,122.0 177.9,166.0 113.8,203.0 37.6,159.0"
            fill={palette.faceLit}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </g>
        <polygon
          points="104.3,129.5 106.9,131.0 104.3,132.5 101.7,131.0"
          fill={palette.pink}
          stroke={palette.pink}
          strokeWidth=".85"
          strokeLinejoin="round"
        />
        <polygon
          points="109.5,132.5 112.1,134.0 109.5,135.5 106.9,134.0"
          fill={palette.yellow}
          stroke={palette.yellow}
          strokeWidth=".85"
          strokeLinejoin="round"
        />
        <polygon
          points="114.7,135.5 117.3,137.0 114.7,138.5 112.1,137.0"
          fill={palette.teal}
          stroke={palette.teal}
          strokeWidth=".85"
          strokeLinejoin="round"
        />
        <g opacity="0">
          <line
            x1="96.5"
            y1="135.0"
            x2="115.5"
            y2="146.0"
            stroke={palette.pink}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="1"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="opacity"
            values="0;0;1;1;0"
            keyTimes="0;0.000;0.020;.96;1"
            dur="9s"
            repeatCount="indefinite"
          />
        </g>
        <g opacity="0">
          <line
            x1="96.0"
            y1="141.3"
            x2="125.5"
            y2="158.3"
            stroke={palette.ink}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.75"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="opacity"
            values="0;0;1;1;0"
            keyTimes="0;0.100;0.120;.96;1"
            dur="9s"
            repeatCount="indefinite"
          />
        </g>
        <g opacity="0">
          <line
            x1="90.4"
            y1="144.5"
            x2="112.9"
            y2="157.5"
            stroke={palette.teal}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="1"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="opacity"
            values="0;0;1;1;0"
            keyTimes="0;0.200;0.220;.96;1"
            dur="9s"
            repeatCount="indefinite"
          />
        </g>
        <g opacity="0">
          <line
            x1="90.0"
            y1="150.8"
            x2="116.0"
            y2="165.8"
            stroke={palette.ink}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.75"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="opacity"
            values="0;0;1;1;0"
            keyTimes="0;0.300;0.320;.96;1"
            dur="9s"
            repeatCount="indefinite"
          />
        </g>
        <g opacity="0">
          <line
            x1="84.3"
            y1="154.0"
            x2="99.9"
            y2="163.0"
            stroke={palette.orange}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="1"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="opacity"
            values="0;0;1;1;0"
            keyTimes="0;0.400;0.420;.96;1"
            dur="9s"
            repeatCount="indefinite"
          />
        </g>
        <g opacity="0">
          <line
            x1="73.5"
            y1="154.3"
            x2="106.4"
            y2="173.3"
            stroke={palette.ink}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.75"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="opacity"
            values="0;0;1;1;0"
            keyTimes="0;0.500;0.520;.96;1"
            dur="9s"
            repeatCount="indefinite"
          />
        </g>
        <g opacity="0">
          <line
            x1="62.7"
            y1="154.5"
            x2="74.8"
            y2="161.5"
            stroke={palette.pink}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="1"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="opacity"
            values="0;0;1;1;0"
            keyTimes="0;0.600;0.620;.96;1"
            dur="9s"
            repeatCount="indefinite"
          />
        </g>
        <g opacity="0">
          <line
            x1="57.1"
            y1="157.8"
            x2="81.3"
            y2="171.8"
            stroke={palette.ink}
            strokeWidth="2"
            strokeLinecap="round"
            opacity="0.75"
          />
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="opacity"
            values="0;0;1;1;0"
            keyTimes="0;0.700;0.720;.96;1"
            dur="9s"
            repeatCount="indefinite"
          />
        </g>
        <animateTransform
          end="44.5s"
          fill="freeze"
          attributeName="transform"
          type="translate"
          values="0 0;0 -3;0 0"
          dur="4.6s"
          begin="0s"
          repeatCount="indefinite"
          calcMode="spline"
          keySplines=".45 0 .55 1;.45 0 .55 1"
        />
      </g>
      <g opacity="0">
        <polygon
          points="321.6,154.0 401.3,200.0 399.6,201.0 319.9,155.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.065)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.065)};${shadowOpacity(0.039)};${shadowOpacity(0.065)}`}
            dur="4.2s"
            begin="0s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="306.0,163.0 385.7,209.0 368.4,219.0 288.7,173.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.075)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.075)};${shadowOpacity(0.045)};${shadowOpacity(0.075)}`}
            dur="4s"
            begin="0.25s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="274.9,181.0 354.5,227.0 337.2,237.0 257.5,191.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.086)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.086)};${shadowOpacity(0.051)};${shadowOpacity(0.086)}`}
            dur="4.4s"
            begin="0.5s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="243.7,199.0 323.4,245.0 306.0,255.0 226.4,209.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.096)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.096)};${shadowOpacity(0.058)};${shadowOpacity(0.096)}`}
            dur="4.8s"
            begin="0.75s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <g>
          <g>
            <polygon
              points="309.5,98.0 399.6,150.0 399.6,155.0 309.5,103.0"
              fill={palette.faceCard}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="416.9,140.0 399.6,150.0 399.6,155.0 416.9,145.0"
              fill={palette.faceCardDark}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="326.8,88.0 416.9,140.0 399.6,150.0 309.5,98.0"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <polygon
            points="330.3,94.0 340.7,100.0 330.3,106.0 319.9,100.0"
            fill={palette.teal}
            stroke={palette.ink}
            strokeWidth=".85"
            strokeLinejoin="round"
          />
          <line
            x1="342.4"
            y1="107.0"
            x2="385.7"
            y2="132.0"
            stroke={palette.lineMuted}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -2.5;0 0"
            dur="4.2s"
            begin="0s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <g>
            <polygon
              points="278.3,120.0 368.4,172.0 368.4,177.0 278.3,125.0"
              fill={palette.pink}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="396.1,156.0 368.4,172.0 368.4,177.0 396.1,161.0"
              fill={palette.shadowFill}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="306.0,104.0 396.1,156.0 368.4,172.0 278.3,120.0"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <polygon
            points="307.8,111.0 325.1,121.0 307.8,131.0 290.5,121.0"
            fill={palette.teal}
            stroke={palette.ink}
            strokeWidth=".85"
            strokeLinejoin="round"
          />
          <line
            x1="327.7"
            y1="127.5"
            x2="377.9"
            y2="156.5"
            stroke={palette.ink}
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <line
            x1="319.0"
            y1="132.5"
            x2="353.7"
            y2="152.5"
            stroke={palette.lineMuted}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -2.5;0 0"
            dur="4s"
            begin="0.25s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <g>
            <polygon
              points="247.2,142.0 337.2,194.0 337.2,199.0 247.2,147.0"
              fill={palette.faceCard}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="364.9,178.0 337.2,194.0 337.2,199.0 364.9,183.0"
              fill={palette.faceCardDark}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="274.9,126.0 364.9,178.0 337.2,194.0 247.2,142.0"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <polygon
            points="276.6,133.0 293.9,143.0 276.6,153.0 259.3,143.0"
            fill={palette.faceCard}
            stroke={palette.ink}
            strokeWidth=".85"
            strokeLinejoin="round"
          />
          <line
            x1="296.5"
            y1="149.5"
            x2="336.4"
            y2="172.5"
            stroke={palette.lineMuted}
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <line
            x1="287.9"
            y1="154.5"
            x2="322.5"
            y2="174.5"
            stroke={palette.lineMuted}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -2.5;0 0"
            dur="4.4s"
            begin="0.5s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <g>
            <polygon
              points="216.0,164.0 306.0,216.0 306.0,221.0 216.0,169.0"
              fill={palette.faceCard}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="333.8,200.0 306.0,216.0 306.0,221.0 333.8,205.0"
              fill={palette.faceCardDark}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="243.7,148.0 333.8,200.0 306.0,216.0 216.0,164.0"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <polygon
            points="245.4,155.0 262.7,165.0 245.4,175.0 228.1,165.0"
            fill={palette.faceCard}
            stroke={palette.ink}
            strokeWidth=".85"
            strokeLinejoin="round"
          />
          <line
            x1="265.3"
            y1="171.5"
            x2="294.8"
            y2="188.5"
            stroke={palette.lineMuted}
            strokeWidth="3.5"
            strokeLinecap="round"
          />
          <line
            x1="256.7"
            y1="176.5"
            x2="291.3"
            y2="196.5"
            stroke={palette.lineMuted}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -2.5;0 0"
            dur="4.8s"
            begin="0.75s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <animate
          end="44.5s"
          fill="freeze"
          attributeName="opacity"
          values="0;1;1;0;0"
          keyTimes="0;.05;.31;.35;1"
          dur="9s"
          begin="-7.40s"
          repeatCount="indefinite"
        />
        <animateTransform
          end="44.5s"
          fill="freeze"
          attributeName="transform"
          type="translate"
          values="0 14;0 0;0 0;0 -14;0 -14"
          keyTimes="0;.05;.31;.35;1"
          calcMode="spline"
          keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
          dur="9s"
          begin="-7.40s"
          repeatCount="indefinite"
        />
      </g>
      <g opacity="0">
        <polygon
          points="345.9,168.0 401.3,200.0 392.6,205.0 337.2,173.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.065)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.065)};${shadowOpacity(0.039)};${shadowOpacity(0.065)}`}
            dur="4.2s"
            begin="0s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="299.1,167.0 366.7,206.0 326.8,229.0 259.3,190.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.075)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.075)};${shadowOpacity(0.045)};${shadowOpacity(0.075)}`}
            dur="4.6s"
            begin="0.4s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="245.4,198.0 325.1,244.0 313.0,251.0 233.3,205.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.086)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.086)};${shadowOpacity(0.051)};${shadowOpacity(0.086)}`}
            dur="5s"
            begin="0.8s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <g>
          <g>
            <polygon
              points="326.8,116.0 392.6,154.0 392.6,159.0 326.8,121.0"
              fill={palette.pink}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="418.6,139.0 392.6,154.0 392.6,159.0 418.6,144.0"
              fill={palette.shadowFill}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="352.8,101.0 418.6,139.0 392.6,154.0 326.8,116.0"
              fill={palette.accentSoft}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <line
            x1="351.9"
            y1="110.5"
            x2="401.3"
            y2="139.0"
            stroke={palette.pink}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <line
            x1="343.3"
            y1="115.5"
            x2="375.3"
            y2="134.0"
            stroke={palette.pink}
            strokeWidth="3"
            strokeLinecap="round"
            opacity="0.6"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -2.5;0 0"
            dur="4.2s"
            begin="0s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <g>
            <polygon
              points="248.9,137.0 326.8,182.0 326.8,187.0 248.9,142.0"
              fill={palette.faceCard}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="377.1,153.0 326.8,182.0 326.8,187.0 377.1,158.0"
              fill={palette.faceCardDark}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="299.1,108.0 377.1,153.0 326.8,182.0 248.9,137.0"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <polygon
            points="299.1,116.0 311.2,123.0 299.1,130.0 287.0,123.0"
            fill={palette.teal}
            stroke={palette.ink}
            strokeWidth=".85"
            strokeLinejoin="round"
          />
          <line
            x1="314.7"
            y1="129.0"
            x2="352.8"
            y2="151.0"
            stroke={palette.lineMuted}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <line
            x1="305.2"
            y1="134.5"
            x2="350.2"
            y2="160.5"
            stroke={palette.lineMuted}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <line
            x1="295.7"
            y1="140.0"
            x2="325.1"
            y2="157.0"
            stroke={palette.lineMuted}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <line
            x1="286.1"
            y1="145.5"
            x2="326.0"
            y2="168.5"
            stroke={palette.lineMuted}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -2.5;0 0"
            dur="4.6s"
            begin="0.4s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <g>
            <polygon
              points="222.9,156.0 313.0,208.0 313.0,213.0 222.9,161.0"
              fill={palette.faceCard}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="335.5,195.0 313.0,208.0 313.0,213.0 335.5,200.0"
              fill={palette.faceCardDark}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="245.4,143.0 335.5,195.0 313.0,208.0 222.9,156.0"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <line
            x1="242.8"
            y1="154.5"
            x2="289.6"
            y2="181.5"
            stroke={palette.dot}
            strokeWidth="3"
            strokeLinecap="round"
          />
          <polygon
            points="314.7,189.0 326.8,196.0 314.7,203.0 302.6,196.0"
            fill={palette.teal}
            stroke={palette.ink}
            strokeWidth=".85"
            strokeLinejoin="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -2.5;0 0"
            dur="5s"
            begin="0.8s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <animate
          end="44.5s"
          fill="freeze"
          attributeName="opacity"
          values="0;1;1;0;0"
          keyTimes="0;.05;.31;.35;1"
          dur="9s"
          begin="-4.40s"
          repeatCount="indefinite"
        />
        <animateTransform
          end="44.5s"
          fill="freeze"
          attributeName="transform"
          type="translate"
          values="0 14;0 0;0 0;0 -14;0 -14"
          keyTimes="0;.05;.31;.35;1"
          calcMode="spline"
          keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
          dur="9s"
          begin="-4.40s"
          repeatCount="indefinite"
        />
      </g>
      <g opacity="0">
        <polygon
          points="302.6,155.0 314.7,162.0 297.4,172.0 285.3,165.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.04)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.04)};${shadowOpacity(0.024)};${shadowOpacity(0.04)}`}
            dur="3.4s"
            begin="0s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="344.1,177.0 358.9,185.5 344.1,194.0 329.4,185.5"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.04)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.04)};${shadowOpacity(0.024)};${shadowOpacity(0.04)}`}
            dur="3.9s"
            begin="0.3s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="310.4,183.5 348.5,205.5 310.4,227.5 272.3,205.5"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.158)}
        />
        <polygon
          points="371.9,202.0 388.3,211.5 371.9,221.0 355.4,211.5"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.04)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.04)};${shadowOpacity(0.024)};${shadowOpacity(0.04)}`}
            dur="4.9s"
            begin="0.8999999999999999s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="238.5,204.0 255.8,214.0 240.2,223.0 222.9,213.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.049)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.049)};${shadowOpacity(0.03)};${shadowOpacity(0.049)}`}
            dur="3.4s"
            begin="1.2s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <polygon
          points="287.0,238.0 299.1,245.0 288.7,251.0 276.6,244.0"
          fill={palette.shadowFill}
          fillOpacity={shadowOpacity(0.04)}
        >
          <animate
            end="44.5s"
            fill="freeze"
            attributeName="fill-opacity"
            values={`${shadowOpacity(0.04)};${shadowOpacity(0.024)};${shadowOpacity(0.04)}`}
            dur="3.9s"
            begin="0s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </polygon>
        <g>
          <g>
            <polygon
              points="279.2,72.5 301.7,85.5 301.7,96.5 279.2,83.5"
              fill={palette.pink}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="315.6,77.5 301.7,85.5 301.7,96.5 315.6,88.5"
              fill={palette.shadowFill}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="293.1,64.5 315.6,77.5 301.7,85.5 279.2,72.5"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -4;0 0"
            dur="3.4s"
            begin="0s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <polygon
            points="344.1,80.2 331.2,95.0 344.1,102.5"
            fill={palette.faceLit}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="344.1,80.2 344.1,102.5 357.1,95.0"
            fill={palette.faceCard}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="344.1,109.8 331.2,95.0 344.1,102.5"
            fill={palette.faceCard}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="344.1,109.8 344.1,102.5 357.1,95.0"
            fill={palette.faceCardDark}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -4;0 0"
            dur="3.9s"
            begin="0.3s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <polygon
            points="272.3,145.5 310.4,167.5 310.4,211.5 272.3,189.5"
            fill={palette.teal}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="348.5,145.5 310.4,167.5 310.4,211.5 348.5,189.5"
            fill={palette.tealShade}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="310.4,123.5 348.5,145.5 310.4,167.5 272.3,145.5"
            fill={palette.faceLit}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
        </g>
        <g>
          <g>
            <polygon
              points="355.4,116.5 371.9,126.0 371.9,145.0 355.4,135.5"
              fill={palette.faceCard}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="388.3,116.5 371.9,126.0 371.9,145.0 388.3,135.5"
              fill={palette.faceCardDark}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="371.9,107.0 388.3,116.5 371.9,126.0 355.4,116.5"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -4;0 0"
            dur="4.9s"
            begin="0.8999999999999999s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <polygon
            points="221.2,156.0 238.5,166.0 238.5,134.0"
            fill={palette.pink}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="255.8,156.0 238.5,166.0 238.5,134.0"
            fill={palette.shadowFill}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -4;0 0"
            dur="3.4s"
            begin="1.2s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <g>
            <polygon
              points="274.9,121.0 287.0,128.0 287.0,142.0 274.9,135.0"
              fill={palette.faceCard}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="299.1,121.0 287.0,128.0 287.0,142.0 299.1,135.0"
              fill={palette.faceCardDark}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
            <polygon
              points="287.0,114.0 299.1,121.0 287.0,128.0 274.9,121.0"
              fill={palette.faceLit}
              stroke={palette.ink}
              strokeWidth="1"
              strokeLinejoin="round"
            />
          </g>
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -4;0 0"
            dur="3.9s"
            begin="0s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <g>
          <polygon
            points="331.2,209.5 349.3,220.0 349.3,186.4"
            fill={palette.faceCard}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <polygon
            points="367.5,209.5 349.3,220.0 349.3,186.4"
            fill={palette.faceCardDark}
            stroke={palette.ink}
            strokeWidth="1"
            strokeLinejoin="round"
          />
          <animateTransform
            end="44.5s"
            fill="freeze"
            attributeName="transform"
            type="translate"
            values="0 0;0 -4;0 0"
            dur="4.4s"
            begin="0.3s"
            repeatCount="indefinite"
            calcMode="spline"
            keySplines=".45 0 .55 1;.45 0 .55 1"
          />
        </g>
        <animate
          end="44.5s"
          fill="freeze"
          attributeName="opacity"
          values="0;1;1;0;0"
          keyTimes="0;.05;.31;.35;1"
          dur="9s"
          begin="-1.40s"
          repeatCount="indefinite"
        />
        <animateTransform
          end="44.5s"
          fill="freeze"
          attributeName="transform"
          type="translate"
          values="0 14;0 0;0 0;0 -14;0 -14"
          keyTimes="0;.05;.31;.35;1"
          calcMode="spline"
          keySplines=".45 0 .55 1;.45 0 .55 1;.45 0 .55 1;.45 0 .55 1"
          dur="9s"
          begin="-1.40s"
          repeatCount="indefinite"
        />
      </g>
    </svg>
  );
};

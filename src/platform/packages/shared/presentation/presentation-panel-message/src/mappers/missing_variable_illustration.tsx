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

interface IllustrationColors {
  readonly border: string;
  readonly line: string;
  readonly bars: string;
  readonly arrow: string;
  readonly container: string;
  readonly field: string;
  readonly chevron: string;
  readonly chevronEdge: string;
}

// The colors of the design, which is drawn for the light theme.
const LIGHT_COLORS: IllustrationColors = {
  border: '#E3E8F2',
  line: '#BFDBFF',
  bars: '#61A2FF',
  arrow: '#B8C7E4',
  container: '#F7F9FC',
  field: '#FFFFFF',
  chevron: '#9CACC7',
  chevronEdge: '#BDC6D8',
};

/**
 * Decorative illustration for a panel that is waiting on a control: two dropdowns feeding a chart.
 * It carries no meaning of its own, because the message's title and body already say what to do.
 */
export const MissingVariableIllustration = () => {
  const { euiTheme, colorMode } = useEuiTheme();
  const clipId = useGeneratedHtmlId({ prefix: 'missingVariableIllustrationClip' });

  const { colors } = euiTheme;
  const illustrationColors: IllustrationColors =
    colorMode === 'DARK'
      ? {
          border: colors.borderBasePlain,
          line: colors.borderBasePrimary,
          bars: colors.backgroundFilledPrimary,
          arrow: colors.borderBasePlain,
          container: colors.backgroundBaseSubdued,
          field: colors.backgroundBasePlain,
          chevron: colors.textSubdued,
          chevronEdge: colors.borderBasePlain,
        }
      : LIGHT_COLORS;

  return (
    <svg
      width={120}
      height={69}
      viewBox="0 0 120 69"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      aria-hidden="true"
      focusable="false"
      data-test-subj="missingVariableIllustration"
    >
      <path
        d="M69 63L69.1865 62.9975L69.5306 62.978L69.7971 62.948L70.1314 62.8903L70.3241 62.8468L70.5741 62.7796L70.7973 62.7102L71.0119 62.6358L71.2207 62.5573L71.5257 62.4328C71.6918 62.3626 71.8659 62.2847 72.0505 62.1988L72.3354 62.0638L73.5366 61.4755C73.9652 61.2735 74.2652 61.1501 74.5027 61.0798C74.649 61.0364 74.7721 61.0132 74.8871 61.0043L75 61V68C75 68.5523 74.5523 69 74 69H46C45.4477 69 45 68.5523 45 68V66C46 66 48.5 62 51 62C53.5 62 56 65 57 65C58 65 60.2305 57.0056 62.8652 57.0028L64.032 57.001L64.573 58.2063L64.8454 58.8006L65.1353 59.4132C65.6518 60.4818 66.0899 61.2555 66.5265 61.8043C66.6066 61.9049 66.6868 61.9982 66.7674 62.0844C66.8621 62.1854 66.9557 62.2752 67.0501 62.3558L67.1926 62.4698C67.4114 62.6342 67.639 62.7544 67.8838 62.8384C68.0903 62.9093 68.3087 62.9543 68.5445 62.9784L68.6856 62.9902L68.8388 62.9975L69 63ZM75 51V57L74.8135 57.0025L74.4694 57.022L74.2029 57.052L73.8716 57.1091L73.6759 57.1532L73.4259 57.2204L73.1218 57.3169L72.9881 57.3642C72.8639 57.409 72.7354 57.4589 72.6018 57.5138L72.4743 57.5672C72.3082 57.6374 72.1341 57.7153 71.9495 57.8012L71.6646 57.9362L70.4012 58.5538L70.0492 58.7125L69.8623 58.7906L69.6055 58.8863L69.4284 58.9398C69.3194 58.7581 69.1916 58.5278 69.048 58.2534L68.8876 57.942L68.655 57.472L68.6387 57H69C70 57 72 51 75 51Z"
        fill={illustrationColors.border}
      />
      <path
        d="M75 60C74.4927 60 74.0123 60.1458 73.1103 60.571L71.9015 61.1628C70.6202 61.7798 69.9243 62 69 62C67.6159 62 66.9967 61.1347 65.4839 57.7939L64.8471 56.3738L64.501 55.6254L64.2885 55.1804C63.5706 53.6981 63.1258 53 63 53C62.5335 53 62.0333 53.2522 61.0095 53.9971L60.1188 54.656L59.6612 54.9809C58.5764 55.7283 57.9068 56 57 56C55.7312 56 55.0341 55.3109 53.5081 53.061L52.7341 51.915L52.4622 51.5279L52.2013 51.1704C51.5829 50.3423 51.2135 50 51 50C50.7055 50 50.1145 50.6511 48.9828 52.3299L48.4919 53.061L48.1658 53.5356C46.8595 55.4092 46.1748 56 45 56V54C45.2945 54 45.8855 53.3489 47.0172 51.6701L47.5081 50.939L47.8342 50.4644C49.1405 48.5908 49.8252 48 51 48C52.2688 48 52.9659 48.6891 54.4919 50.939L55.2659 52.085L55.5378 52.4721L55.7987 52.8296C56.4171 53.6577 56.7865 54 57 54C57.4665 54 57.9667 53.7478 58.9905 53.0029L59.8812 52.344L60.3388 52.0191C61.4236 51.2717 62.0932 51 63 51C64.3841 51 65.0033 51.8653 66.5161 55.2061L67.1529 56.6262L67.499 57.3746L67.7115 57.8196C68.4294 59.3019 68.8742 60 69 60C69.5073 60 69.9877 59.8542 70.8897 59.429L72.0985 58.8372C73.3798 58.2202 74.0757 58 75 58V60Z"
        fill={illustrationColors.line}
      />
      <path
        d="M51 60V67.8889C51 68.5026 50.5523 69 50 69H46C45.4477 69 45 68.5026 45 67.8889V60C45 59.4477 45.4477 59 46 59H50C50.5523 59 51 59.4477 51 60ZM59 59V68C59 68.5523 58.5523 69 58 69H54C53.4477 69 53 68.5523 53 68V59C53 58.4477 53.4477 58 54 58H58C58.5523 58 59 58.4477 59 59ZM67 64V68C67 68.5523 66.5523 69 66 69H62C61.4477 69 61 68.5523 61 68V64C61 63.4477 61.4477 63 62 63H66C66.5523 63 67 63.4477 67 64ZM75 66V68C75 68.5523 74.5523 69 74 69H70C69.4477 69 69 68.5523 69 68V66C69 65.4477 69.4477 65 70 65H74C74.5523 65 75 65.4477 75 66Z"
        fill={illustrationColors.bars}
      />
      <path
        d="M61 26C61 25.4477 60.5523 25 60 25C59.4477 25 59 25.4477 59 26H60H61ZM59.2929 38.6964C59.6834 39.0869 60.3166 39.0869 60.7071 38.6964L67.0711 32.3324C67.4616 31.9419 67.4616 31.3087 67.0711 30.9182C66.6805 30.5277 66.0474 30.5277 65.6569 30.9182L60 36.575L54.3431 30.9182C53.9526 30.5277 53.3195 30.5277 52.9289 30.9182C52.5384 31.3087 52.5384 31.9419 52.9289 32.3324L59.2929 38.6964ZM59 29.9964C59 30.5487 59.4477 30.9964 60 30.9964C60.5523 30.9964 61 30.5487 61 29.9964H60H59ZM61 33.9928C61 33.4406 60.5523 32.9928 60 32.9928C59.4477 32.9928 59 33.4406 59 33.9928H60H61ZM60 26H59V29.9964H60H61V26H60ZM60 33.9928H59V37.9893H60H61V33.9928H60Z"
        fill={illustrationColors.arrow}
      />
      <g clipPath={`url(#${clipId})`}>
        <path
          d="M112.5 0.317383H7.5C3.53045 0.317383 0.3125 3.58243 0.3125 7.61007V18.3906C0.3125 22.4182 3.53045 25.6832 7.5 25.6832H112.5C116.47 25.6832 119.688 22.4182 119.688 18.3906V7.61007C119.688 3.58243 116.47 0.317383 112.5 0.317383Z"
          fill={illustrationColors.container}
        />
        <path
          d="M112.5 0.317383H7.5C3.53045 0.317383 0.3125 3.58243 0.3125 7.61007V18.3906C0.3125 22.4182 3.53045 25.6832 7.5 25.6832H112.5C116.47 25.6832 119.688 22.4182 119.688 18.3906V7.61007C119.688 3.58243 116.47 0.317383 112.5 0.317383Z"
          stroke={illustrationColors.border}
        />
        <path
          d="M53.125 5.70703H9.375C6.95875 5.70703 5 7.69445 5 10.1461V15.8534C5 18.305 6.95875 20.2924 9.375 20.2924H53.125C55.5412 20.2924 57.5 18.305 57.5 15.8534V10.1461C57.5 7.69445 55.5412 5.70703 53.125 5.70703Z"
          fill={illustrationColors.field}
          stroke={illustrationColors.border}
          strokeWidth="2"
        />
        <path
          d="M32.5 9.51172H10.625C9.58947 9.51172 8.75 10.3635 8.75 11.4142V14.5849C8.75 15.6356 9.58947 16.4873 10.625 16.4873H32.5C33.5355 16.4873 34.375 15.6356 34.375 14.5849V11.4142C34.375 10.3635 33.5355 9.51172 32.5 9.51172Z"
          fill={illustrationColors.border}
          stroke={illustrationColors.border}
          strokeWidth="2"
        />
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M49.3752 14.7711L52.9043 11.1904L53.3462 11.6388L49.3752 15.6679L45.4043 11.6388L45.8462 11.1904L49.3752 14.7711Z"
          fill={illustrationColors.chevron}
          stroke={illustrationColors.chevronEdge}
          strokeLinejoin="round"
        />
        <path
          d="M110.625 5.70703H66.875C64.4588 5.70703 62.5 7.69445 62.5 10.1461V15.8534C62.5 18.305 64.4588 20.2924 66.875 20.2924H110.625C113.041 20.2924 115 18.305 115 15.8534V10.1461C115 7.69445 113.041 5.70703 110.625 5.70703Z"
          fill={illustrationColors.field}
          stroke={illustrationColors.border}
          strokeWidth="2"
        />
        <path
          d="M90 9.51172H68.125C67.0895 9.51172 66.25 10.3635 66.25 11.4142V14.5849C66.25 15.6356 67.0895 16.4873 68.125 16.4873H90C91.0355 16.4873 91.875 15.6356 91.875 14.5849V11.4142C91.875 10.3635 91.0355 9.51172 90 9.51172Z"
          fill={illustrationColors.border}
          stroke={illustrationColors.border}
          strokeWidth="2"
        />
        <path
          fillRule="evenodd"
          clipRule="evenodd"
          d="M106.875 14.7711L110.404 11.1904L110.846 11.6388L106.875 15.6679L102.904 11.6388L103.346 11.1904L106.875 14.7711Z"
          fill={illustrationColors.chevron}
          stroke={illustrationColors.chevronEdge}
          strokeLinejoin="round"
        />
      </g>
      <defs>
        <clipPath id={clipId}>
          <rect width="120" height="26" fill={illustrationColors.field} />
        </clipPath>
      </defs>
    </svg>
  );
};

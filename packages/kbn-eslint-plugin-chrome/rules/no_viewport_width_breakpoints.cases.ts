/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the "Elastic License
 * 2.0", the "GNU Affero General Public License v3.0 only", and the "Server Side
 * Public License v 1"; you may not use this file except in compliance with, at
 * your election, the "Elastic License 2.0", the "GNU Affero General Public
 * License v3.0 only", or the "Server Side Public License, v 1".
 */

/** Rule test cases, replayed through Oxlint's RuleTester by `__fixtures__/run_rule_tests.mjs`. */
export const noViewportWidthBreakpointsCases = {
  valid: [
    // EUI breakpoint mixins and hooks
    {
      name: 'EUI breakpoint mixin in template literal',
      code: `
        const styles = css\`
          \${euiMaxBreakpoint(euiThemeContext, 'm')} {
            flex-direction: column;
          }
        \`;
      `,
    },
    {
      name: 'EUI breakpoint mixins as computed object keys',
      code: `
        const styles = css({
          [euiMinBreakpoint(euiThemeContext, 'l')]: { display: 'grid' },
          [euiBreakpoint(euiThemeContext, ['xs', 's'])]: { display: 'none' },
        });
      `,
    },
    // CSS @container width queries are allowed
    {
      name: 'CSS @container width query',
      code: `
        const styles = css\`
          container-type: inline-size;
          @container (max-width: 600px) {
            flex-direction: column;
          }
        \`;
      `,
    },
    // Non-width @media queries
    {
      name: '@media print with max-width inside rule body',
      code: `
        const styles = css\`
          @media print {
            max-width: 100%;
            min-width: 0;
          }
        \`;
      `,
    },
    {
      name: '@media prefers-reduced-motion with width property in body',
      code: `
        const styles = css\`
          @media (prefers-reduced-motion: reduce) {
            width: 100%;
            transition: none;
          }
        \`;
      `,
    },
    {
      name: '@media forced-colors',
      code: `
        const styles = css\`
          @media (forced-colors: active) {
            border-color: ButtonText;
          }
        \`;
      `,
    },
    {
      name: '@media hover and pointer',
      code: `
        const styles = css\`
          @media (hover: hover) and (pointer: fine) {
            opacity: 1;
          }
        \`;
      `,
    },
    {
      name: '@media screen without width condition',
      code: `
        const styles = css\`
          @media screen {
            max-width: 1200px;
          }
        \`;
      `,
    },
    {
      name: 'non-width @media object keys including max-height',
      code: `
        const styles = css({
          '@media print': { display: 'none' },
          '@media (prefers-reduced-motion: reduce)': { animation: 'none' },
          '@media (max-height: 240px)': { overflowY: 'auto' },
        });
      `,
    },
    {
      name: 'CSS comment mentioning @media width query',
      code: `
        const styles = css\`
          /* previously @media (max-width: 768px) */
          display: flex;
        \`;
      `,
    },
    {
      name: 'doc string mentioning @media (width) without value or comparator',
      code: `const desc = 'The value seen as the CSS viewport @media (width)';`,
    },
    {
      name: 'TypeScript literal type annotation',
      code: `type MediaRule = '@media (max-width: 768px)';`,
    },
    {
      name: 'JSX prose text',
      code: `const el = <p>Do not use @media (max-width: 768px) in components</p>;`,
    },
    // Non-width matchMedia calls
    {
      name: 'matchMedia prefers-reduced-motion',
      code: `window.matchMedia('(prefers-reduced-motion: reduce)').matches;`,
    },
    {
      name: 'optional-chained matchMedia prefers-color-scheme',
      code: `window.matchMedia?.('(prefers-color-scheme: dark)').matches;`,
    },
    {
      name: 'matchMedia forced-colors',
      code: `window.matchMedia('(forced-colors: active)');`,
    },
    {
      name: 'matchMedia print',
      code: `window.matchMedia('print');`,
    },
    {
      name: 'matchMedia max-height',
      code: `window.matchMedia('(max-height: 600px)');`,
    },
    {
      name: 'matchMedia with non-width local constant',
      code: `
        const REDUCED_MOTION_QUERY = '(prefers-reduced-motion: reduce)';
        window.matchMedia(REDUCED_MOTION_QUERY);
      `,
    },
    {
      name: 'matchMedia with dynamic query parameter',
      code: `const useMediaQuery = (query: string) => window.matchMedia(query);`,
    },
    {
      name: 'feature detection without calling matchMedia',
      code: `const hasMatchMedia = typeof window !== 'undefined' && typeof window.matchMedia === 'function';`,
    },
    // Non-innerWidth window properties & element measurements
    {
      name: 'non-width window properties',
      code: `const height = window.innerHeight; const scroll = window.scrollX;`,
    },
    {
      name: 'local variable named innerWidth',
      code: `const innerWidth = containerRect.width - padding;`,
    },
    {
      name: 'element clientWidth measurement',
      code: `const width = containerRef.current?.clientWidth ?? 0;`,
    },
    // Shadowed local variables
    {
      name: 'shadowed window parameter',
      code: `
        function measure(window: { innerWidth: number }) {
          return window.innerWidth;
        }
      `,
    },
    {
      name: 'shadowed self variable',
      code: `
        function check() {
          const self = { innerWidth: 100 };
          return self.innerWidth;
        }
      `,
    },
    {
      name: 'shadowed matchMedia parameter',
      code: `
        function check(matchMedia: (q: string) => boolean) {
          return matchMedia('(max-width: 768px)');
        }
      `,
    },
    {
      name: 'reassigned local query variable is not resolved statically',
      code: `
        let query = '(max-width: 768px)';
        query = '(prefers-reduced-motion: reduce)';
        window.matchMedia(query);
      `,
    },
    {
      name: 'assignment to window.innerWidth',
      code: `window.innerWidth = 800;`,
    },
  ],
  invalid: [
    // Raw width @media in tagged template literals
    {
      name: 'raw @media max-width in css tagged template',
      code: `
        const styles = css\`
          @media (max-width: 768px) {
            flex-direction: column;
          }
        \`;
      `,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    {
      name: 'raw @media min-width with interpolated breakpoint',
      code: `
        const styles = css\`
          @media only screen and (min-width: \${euiTheme.breakpoint.m}px) {
            display: grid;
          }
        \`;
      `,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    {
      name: 'raw @media max-width in styled component',
      code: `
        const Styled = styled.div\`
          @media (max-width: \${(props) => props.theme.eui.euiBreakpoints.m}) {
            padding: 0;
          }
        \`;
      `,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    // CSS Media Queries Level 4 range syntax
    {
      name: 'Level 4 range syntax (width <= ...)',
      code: `
        const styles = css\`
          @media (width <= 768px) {
            display: block;
          }
        \`;
      `,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    {
      name: 'Level 4 range syntax (... <= width <= ...)',
      code: `
        const styles = css\`
          @media (575px <= width <= 991px) {
            display: flex;
          }
        \`;
      `,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    {
      name: 'mixed non-width and width @media rules in one template',
      code: `
        const styles = css\`
          @media print {
            display: none;
          }
          @media (min-width: 1024px) {
            display: grid;
          }
        \`;
      `,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    // Object keys
    {
      name: 'raw @media width query as string literal object key',
      code: `
        const styles = css({
          '@media (max-width: 768px)': { flexDirection: 'column' },
        });
      `,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    {
      name: 'raw @media width query as computed template literal key',
      code: `
        const styles = css({
          [\`@media (min-width: \${euiTheme.breakpoint.l}px)\`]: { display: 'flex' },
        });
      `,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    {
      name: 'raw @media width query via string concatenation',
      code: `const media = '@media (max-width: ' + breakpoint + 'px)';`,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    {
      name: 'legacy device-width @media query',
      code: `const media = '@media (max-device-width: 768px)';`,
      errors: [{ messageId: 'rawWidthMediaQuery' }],
    },
    // window.innerWidth / globalThis.innerWidth / self.innerWidth
    {
      name: 'window.innerWidth read',
      code: `const isCompact = window.innerWidth < 768;`,
      errors: [{ messageId: 'windowInnerWidth' }],
    },
    {
      name: 'optional-chained window?.innerWidth read',
      code: `const width = window?.innerWidth ?? 1200;`,
      errors: [{ messageId: 'windowInnerWidth' }],
    },
    {
      name: 'computed window["innerWidth"] read',
      code: `const width = window['innerWidth'];`,
      errors: [{ messageId: 'windowInnerWidth' }],
    },
    {
      name: 'globalThis.innerWidth read',
      code: `const width = globalThis.innerWidth;`,
      errors: [{ messageId: 'windowInnerWidth' }],
    },
    {
      name: 'self.innerWidth read',
      code: `const width = self.innerWidth;`,
      errors: [{ messageId: 'windowInnerWidth' }],
    },
    {
      name: 'destructuring innerWidth from window',
      code: `const { innerWidth } = window;`,
      errors: [{ messageId: 'windowInnerWidth' }],
    },
    {
      name: 'aliased destructuring of innerWidth from window',
      code: `const { innerWidth: viewportWidth, innerHeight } = window;`,
      errors: [{ messageId: 'windowInnerWidth' }],
    },
    // Width-based matchMedia calls
    {
      name: 'window.matchMedia with max-width',
      code: `const isSmall = window.matchMedia('(max-width: 768px)').matches;`,
      errors: [{ messageId: 'widthMatchMedia' }],
    },
    {
      name: 'optional-chained matchMedia with template literal min-width',
      code: `const isWide = window.matchMedia?.(\`(min-width: \${bp}px)\`).matches;`,
      errors: [{ messageId: 'widthMatchMedia' }],
    },
    {
      name: 'globalThis.matchMedia with Level 4 range width',
      code: `const mq = globalThis.matchMedia('(width >= 992px)');`,
      errors: [{ messageId: 'widthMatchMedia' }],
    },
    {
      name: 'bare global matchMedia with min-width',
      code: `const mq = matchMedia('(min-width: 600px)');`,
      errors: [{ messageId: 'widthMatchMedia' }],
    },
    {
      name: 'matchMedia with local width query constant',
      code: `
        const MOBILE_QUERY = '(max-width: 767px)';
        const isMobile = window.matchMedia(MOBILE_QUERY).matches;
      `,
      errors: [{ messageId: 'widthMatchMedia' }],
    },
    {
      name: 'matchMedia with concatenated width query',
      code: `const mq = window.matchMedia('(max-width: ' + width + 'px)');`,
      errors: [{ messageId: 'widthMatchMedia' }],
    },
    {
      name: 'matchMedia with conditional width query',
      code: `const mq = window.matchMedia(compact ? '(max-width: 575px)' : '(prefers-reduced-motion: reduce)');`,
      errors: [{ messageId: 'widthMatchMedia' }],
    },
  ],
};

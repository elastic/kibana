/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiAccordion,
  EuiCode,
  EuiCodeBlock,
  EuiLink,
  EuiSpacer,
  EuiTable,
  EuiTableHeaderCell,
  EuiTableRow,
  EuiTableRowCell,
} from '@elastic/eui';
import type { MouseEvent, MutableRefObject } from 'react';
import React from 'react';
import type { Components, ExtraProps } from 'react-markdown';

import styled from 'styled-components';

import { getAnchorId } from './overview';

/** prevents links to the new pages from accessing `window.opener` */
const REL_NOOPENER = 'noopener';

/** prevents search engine manipulation by noting the linked document is not trusted or endorsed by us */
const REL_NOFOLLOW = 'nofollow';

/** prevents the browser from sending the current address as referrer via the Referer HTTP header */
const REL_NOREFERRER = 'noreferrer';

// Maps deprecated code block languages to supported ones in prism.js
const CODE_LANGUAGE_OVERRIDES: Record<string, string> = {
  $json: 'json',
  $yml: 'yml',
};

const StyledH3 = styled.h3`
  scroll-margin-top: 105px;
`;
const StyledH4 = styled.h4`
  scroll-margin-top: 105px;
`;
const StyledH5 = styled.h5`
  scroll-margin-top: 105px;
`;
const StyledH6 = styled.h5`
  scroll-margin-top: 105px;
`;

interface MarkdownNode {
  type: string;
  value?: string;
  children?: MarkdownNode[];
}

const getNodeText = (node: MarkdownNode | undefined): string => {
  if (!node) return '';
  if (node.type === 'text') return node.value ?? '';
  return (node.children ?? []).map(getNodeText).join('');
};

/** Builds the anchor GitHub gives a heading, so in-page links such as `#logs-reference` resolve. */
const getGithubHeadingSlug = (text: string) =>
  text
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}\p{Pc} -]/gu, '')
    .replace(/ /g, '-');

const HEADING_SLUG_PREFIX = '#';

/*
  Registers a heading under its GitHub-style slug. Repeated headings get `-1`, `-2`, ... in document
  order, as on GitHub. Slots held by headings that are no longer in the document are reused.
*/
const registerHeadingSlug = (
  refs: MutableRefObject<Map<string, HTMLDivElement | null>>,
  node: ExtraProps['node'],
  element: HTMLElement | null
) => {
  if (!element) return;
  const slug = getGithubHeadingSlug(getNodeText(node));
  if (!slug) return;
  let key = `${HEADING_SLUG_PREFIX}${slug}`;
  for (let i = 1; ; i++) {
    const existing = refs.current.get(key);
    if (existing === element) return;
    if (!existing?.isConnected) break;
    key = `${HEADING_SLUG_PREFIX}${slug}-${i}`;
  }
  refs.current.set(key, element as HTMLDivElement);
};

const decodeFragment = (fragment: string) => {
  try {
    return decodeURIComponent(fragment);
  } catch {
    return fragment;
  }
};

/*
  Refs passed from the parent component are needed to handle scrolling on selected header in the overviewPage
*/
export const markdownRenderers = (
  refs: MutableRefObject<Map<string, HTMLDivElement | null>>,
  transformImageUri?: (uri: string) => string
): Components => {
  const headingRef = (id: string, node: ExtraProps['node']) => (element: HTMLDivElement | null) => {
    refs.current.set(id, element);
    registerHeadingSlug(refs, node, element);
  };

  return {
    table: ({ children }) => <EuiTable>{children}</EuiTable>,
    tr: ({ children }) => <EuiTableRow>{children}</EuiTableRow>,
    th: ({ children }) => <EuiTableHeaderCell>{children}</EuiTableHeaderCell>,
    td: ({ children }) => <EuiTableRowCell>{children}</EuiTableRowCell>,
    // the headings used in markdown don't match our page so mapping them to the appropriate one
    h1: ({ children, node }) => {
      const id = getAnchorId(
        React.Children.toArray(children)[0]?.toString(),
        node?.position?.start.line
      );
      return <StyledH3 ref={headingRef(id, node)}>{children}</StyledH3>;
    },
    h2: ({ children, node }) => {
      const id = getAnchorId(
        React.Children.toArray(children)[0]?.toString(),
        node?.position?.start.line
      );
      return <StyledH4 ref={headingRef(id, node)}>{children}</StyledH4>;
    },
    h3: ({ children, node }) => {
      const id = getAnchorId(
        React.Children.toArray(children)[0]?.toString(),
        node?.position?.start.line
      );
      return <StyledH5 ref={headingRef(id, node)}>{children}</StyledH5>;
    },
    h4: ({ children, node }) => {
      const id = getAnchorId(
        React.Children.toArray(children)[0]?.toString(),
        node?.position?.start.line
      );
      return <StyledH6 ref={headingRef(id, node)}>{children}</StyledH6>;
    },
    h5: ({ children, node }) => (
      <h6 ref={(element) => registerHeadingSlug(refs, node, element)}>{children}</h6>
    ),
    h6: ({ children, node }) => (
      <h6 ref={(element) => registerHeadingSlug(refs, node, element)}>{children}</h6>
    ),
    a: ({ children, href }) => {
      // In-page links scroll to the heading instead of opening the current page in a new tab
      if (href?.startsWith('#')) {
        const onClick = (event: MouseEvent) => {
          event.preventDefault();
          const key = `${HEADING_SLUG_PREFIX}${decodeFragment(href.slice(1))}`;
          refs.current.get(key)?.scrollIntoView({ behavior: 'smooth' });
        };
        return (
          <EuiLink href={href} onClick={onClick}>
            {children}
          </EuiLink>
        );
      }
      return (
        <EuiLink
          href={href}
          target="_blank"
          rel={`${REL_NOOPENER} ${REL_NOFOLLOW} ${REL_NOREFERRER}`}
        >
          {children}
        </EuiLink>
      );
    },
    code: ({ className, children }) => {
      const langMatch = /language-(\w+)/.exec(className || '');

      // No language class means inline code
      if (!langMatch) {
        return <EuiCode>{children}</EuiCode>;
      }

      let parsedLang = langMatch[1] ?? '';

      // Some integrations export code block content that includes language tags that have since
      // been removed or deprecated in `prism.js`, the upstream depedency that handles syntax highlighting
      // in EuiCodeBlock components
      const languageOverride = parsedLang ? CODE_LANGUAGE_OVERRIDES[parsedLang] : undefined;

      if (languageOverride) {
        parsedLang = languageOverride;
      }

      return (
        <EuiCodeBlock language={parsedLang} overflowHeight={500} isCopyable>
          {children}
        </EuiCodeBlock>
      );
    },
    img: ({ node, ...props }) => {
      const transformedSrc =
        transformImageUri && props.src ? transformImageUri(props.src) : props.src;
      return <img style={{ maxWidth: '100%' }} {...props} src={transformedSrc} alt={props.alt} />;
    },
    details: ({ children, node }) => {
      const [summaryNode, ...bodyNodes] = React.Children.toArray(children).reduce<
        [React.ReactElement | null, React.ReactNode[]]
      >(
        ([summary, body], child) => {
          if (summary === null && React.isValidElement(child) && child.type === 'summary') {
            return [child, body];
          }
          return [summary, [...body, child]];
        },
        [null, []]
      );

      const summaryText = summaryNode
        ? React.Children.toArray(summaryNode.props.children).join('')
        : '';

      const id = getAnchorId(
        React.Children.toArray(children)[0]?.toString(),
        node?.position?.start.line
      );

      return (
        <>
          <EuiAccordion
            id={id}
            buttonContent={summaryText}
            initialIsOpen={false}
            data-test-subj="integrationsDocs.accordion"
          >
            {bodyNodes}
          </EuiAccordion>
          <EuiSpacer size="m" />
        </>
      );
    },
  };
};

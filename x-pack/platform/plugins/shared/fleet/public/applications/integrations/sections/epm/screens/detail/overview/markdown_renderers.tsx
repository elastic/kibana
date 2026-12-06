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
import type { MutableRefObject } from 'react';
import React from 'react';
import type { Components } from 'react-markdown';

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

const getHeadingText = (children: React.ReactNode): string =>
  React.Children.toArray(children)
    .map((child) => {
      if (typeof child === 'string' || typeof child === 'number') {
        return String(child);
      }
      if (React.isValidElement(child)) {
        return getHeadingText(child.props.children);
      }
      return '';
    })
    .join('');

const getMarkdownAnchorId = (children: React.ReactNode): string =>
  getHeadingText(children)
    .trim()
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\p{M}_\s-]/gu, '')
    .replace(/\s+/g, '-');

/*
  Refs passed from the parent component are needed to handle scrolling on selected header in the overviewPage
*/
export const markdownRenderers = (
  refs: MutableRefObject<Map<string, HTMLDivElement | null>>,
  transformImageUri?: (uri: string) => string
): Components => {
  const setHeadingRef =
    (id: string, children: React.ReactNode) => (element: HTMLDivElement | null) => {
      refs.current.set(id, element);
      const markdownAnchorId = getMarkdownAnchorId(children);
      if (markdownAnchorId) {
        refs.current.set(markdownAnchorId, element);
      }
    };

  const handleSamePageAnchorClick = (
    event: React.MouseEvent<HTMLAnchorElement>,
    href: string | undefined
  ) => {
    if (!href?.startsWith('#')) {
      return;
    }
    let target: HTMLDivElement | null | undefined;
    try {
      target = refs.current.get(decodeURIComponent(href.slice(1)));
    } catch {
      return;
    }
    if (!target) {
      return;
    }
    event.preventDefault();
    target.scrollIntoView({ behavior: 'smooth', block: 'start' });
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
      return <StyledH3 ref={setHeadingRef(`${id}`, children)}>{children}</StyledH3>;
    },
    h2: ({ children, node }) => {
      const id = getAnchorId(
        React.Children.toArray(children)[0]?.toString(),
        node?.position?.start.line
      );
      return <StyledH4 ref={setHeadingRef(`${id}`, children)}>{children}</StyledH4>;
    },
    h3: ({ children, node }) => {
      const id = getAnchorId(
        React.Children.toArray(children)[0]?.toString(),
        node?.position?.start.line
      );
      return <StyledH5 ref={setHeadingRef(`${id}`, children)}>{children}</StyledH5>;
    },
    h4: ({ children, node }) => {
      const id = getAnchorId(
        React.Children.toArray(children)[0]?.toString(),
        node?.position?.start.line
      );
      return <StyledH6 ref={setHeadingRef(`${id}`, children)}>{children}</StyledH6>;
    },
    h5: ({ children }) => <h6>{children}</h6>,
    h6: ({ children }) => <h6>{children}</h6>,
    a: ({ children, href }) => {
      const isSamePageAnchor = href?.startsWith('#');
      return (
        <EuiLink
          href={href}
          target={isSamePageAnchor ? undefined : '_blank'}
          rel={`${REL_NOOPENER} ${REL_NOFOLLOW} ${REL_NOREFERRER}`}
          onClick={(event) => handleSamePageAnchorClick(event, href)}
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

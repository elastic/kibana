/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { css } from '@emotion/react';
import {
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiLink,
  EuiMarkdownFormat,
  EuiText,
  useEuiTheme,
  type UseEuiTheme,
} from '@elastic/eui';
import { NIGHTSHIFT_APP_ID } from '@kbn/deeplinks-observability';
import { i18n } from '@kbn/i18n';
import type { About } from '@kbn/nightshift-investigations-plugin/common/ownership';
import React, { useState } from 'react';
import { useCopyInstructions } from '../../chat/use_copy_instructions';
import { AgentActionMenu } from '../../components/ui/agent_action_menu';
import { useInAppClick } from '../../components/ui/service_link';
import { wikiFilterPath } from '../../common/ownership_urls';
import { useKibana } from '../../hooks/use_kibana';
import { useAskNightshiftMessage } from '../knowledge/wiki/use_ask_nightshift';
import { contentWithoutDuplicateTitle, pageMarkdownCss } from '../knowledge/page_markdown';
import { LastUpdatedTip } from './last_updated_tip';
import { FlyoutSection } from './flyout_section';
import type { KnowledgeFilter } from './knowledge_card';

/** About twelve lines of text, then "Show more". */
const FOLDED_HEIGHT = '18em';
const FOLD_FROM_LINES = 12;

const escapeRegExp = (value: string): string => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * The description and body as About shows them, with nothing said twice: the body loses a first
 * heading that repeats the name or says "Overview", and the description is left out when the body
 * already opens with it.
 */
export const aboutText = (
  name: string,
  { description, content }: Pick<About, 'description' | 'content'>
): { description?: string; content: string } => {
  const body = contentWithoutDuplicateTitle(name, content)
    .replace(new RegExp(`^#{1,6}\\s*(overview|about|about ${escapeRegExp(name)})\\s*\n+`, 'i'), '')
    .trim();
  const first = body
    .split('\n')
    .find((line) => line.trim().length > 0)
    ?.trim();
  const repeated = Boolean(description) && (first === description?.trim() || body === '');
  return { description: repeated ? undefined : description?.trim() || undefined, content: body };
};

/** Headings the size of body text with tight spacing, so a page reads as a note, not a document. */
const compactMarkdown = (euiTheme: UseEuiTheme['euiTheme']) => css`
  .euiMarkdownFormat h1,
  .euiMarkdownFormat h2,
  .euiMarkdownFormat h3,
  .euiMarkdownFormat h4 {
    font-size: ${euiTheme.size.base};
    line-height: ${euiTheme.size.l};
    font-weight: ${euiTheme.font.weight.semiBold};
    margin-block: ${euiTheme.size.m} ${euiTheme.size.xs};
  }
  .euiMarkdownFormat > :first-child {
    margin-block-start: 0;
  }
  .euiMarkdownFormat p,
  .euiMarkdownFormat ul,
  .euiMarkdownFormat ol {
    margin-block-end: ${euiTheme.size.s};
  }
  .euiMarkdownFormat li {
    margin-block-end: ${euiTheme.size.xxs};
  }
`;

/**
 * What the wiki stores on a team or service: the description and the markdown of its own wiki
 * page, written by whatever found the record and returned with it, so it is there when the
 * flyout opens.
 */
export const AboutSection = ({
  about,
  name,
  kind,
  filter,
  helpMessage,
}: {
  about?: About;
  name: string;
  kind: 'team' | 'service';
  filter: KnowledgeFilter;
  /** The drafted message for "Help me write this". */
  helpMessage: string;
}) => {
  const { euiTheme } = useEuiTheme();
  const { application } = useKibana().services;
  const inAppClick = useInAppClick();
  const ask = useAskNightshiftMessage();
  const copy = useCopyInstructions();
  const [expanded, setExpanded] = useState(false);

  const shown = about ? aboutText(name, about) : undefined;
  const content = shown?.content ?? '';
  const missing = !about || (content.length === 0 && !shown?.description);
  const lines = content.split('\n').length;
  const href = application.getUrlForApp(NIGHTSHIFT_APP_ID, {
    path: wikiFilterPath(filter, undefined, undefined, { graph: true, open: true }),
  });

  return (
    <FlyoutSection
      title={i18n.translate('xpack.nightshift.aboutSection.title', { defaultMessage: 'About' })}
      testSubject="nightshiftFlyoutAbout"
      titleAdornment={
        about?.updated_at ? (
          <LastUpdatedTip
            at={about.updated_at}
            by={about.learned_in?.label}
            testSubject="nightshiftFlyoutAboutUpdated"
          />
        ) : undefined
      }
    >
      {missing || !about ? (
        <EuiFlexGroup
          gutterSize="s"
          alignItems="center"
          responsive={false}
          wrap
          data-test-subj="nightshiftFlyoutAboutEmpty"
        >
          <EuiFlexItem grow={false}>
            <EuiText size="s" color="subdued">
              {kind === 'team'
                ? i18n.translate('xpack.nightshift.aboutSection.emptyTeam', {
                    defaultMessage: 'The wiki has nothing on this team yet.',
                  })
                : i18n.translate('xpack.nightshift.aboutSection.emptyService', {
                    defaultMessage: 'The wiki has nothing on this service yet.',
                  })}
            </EuiText>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <AgentActionMenu
              onTalk={ask ? () => ask(helpMessage) : undefined}
              onCopy={() => copy(helpMessage, 'wiki')}
              button={(toggle) => (
                <EuiButtonEmpty
                  size="xs"
                  iconType="sparkles"
                  onClick={toggle}
                  data-test-subj="nightshiftFlyoutAboutHelp"
                >
                  {i18n.translate('xpack.nightshift.aboutSection.help', {
                    defaultMessage: 'Help me write this',
                  })}
                </EuiButtonEmpty>
              )}
            />
          </EuiFlexItem>
        </EuiFlexGroup>
      ) : (
        <>
          {shown?.description ? (
            <EuiText size="s" data-test-subj="nightshiftFlyoutAboutDescription">
              <p>{shown.description}</p>
            </EuiText>
          ) : null}
          <div
            className={pageMarkdownCss}
            css={[
              compactMarkdown(euiTheme),
              expanded || lines <= FOLD_FROM_LINES
                ? undefined
                : { maxBlockSize: FOLDED_HEIGHT, overflow: 'hidden' },
            ]}
            data-test-subj="nightshiftFlyoutAboutContent"
          >
            {content ? <EuiMarkdownFormat textSize="s">{content}</EuiMarkdownFormat> : null}
          </div>
          {lines > FOLD_FROM_LINES ? (
            <EuiButtonEmpty
              size="xs"
              flush="left"
              onClick={() => setExpanded((value) => !value)}
              data-test-subj="nightshiftFlyoutAboutToggle"
            >
              {expanded
                ? i18n.translate('xpack.nightshift.aboutSection.less', {
                    defaultMessage: 'Show less',
                  })
                : i18n.translate('xpack.nightshift.aboutSection.more', {
                    defaultMessage: 'Show more',
                  })}
            </EuiButtonEmpty>
          ) : null}
          <EuiText size="xs" color="subdued" css={{ marginBlockStart: euiTheme.size.xs }}>
            {about.status === 'tentative'
              ? `${i18n.translate('xpack.nightshift.aboutSection.tentative', {
                  defaultMessage: 'Not yet confirmed',
                })} · `
              : null}
            <EuiLink
              href={href}
              onClick={inAppClick(href)}
              data-test-subj="nightshiftFlyoutAboutOpenWiki"
            >
              {i18n.translate('xpack.nightshift.aboutSection.openWiki', {
                defaultMessage: 'Open in wiki',
              })}
            </EuiLink>
          </EuiText>
        </>
      )}
    </FlyoutSection>
  );
};

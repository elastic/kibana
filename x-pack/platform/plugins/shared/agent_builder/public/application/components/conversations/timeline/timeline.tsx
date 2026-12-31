/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer, useEuiTheme, type UseEuiTheme } from '@elastic/eui';
import { css } from '@emotion/react';
import type { AgentDefinition, Thread, VersionedAttachment } from '@kbn/agent-builder-common';
import { UserMessageEvent } from './items/user_message_event';
import { SubagentReportEvent } from './items/subagent_report_event';
import { ThreadCreatedEvent } from './items/thread_created_event';
import { AttachmentEvent } from './items/attachment_event';
import { CustomEvent } from './items/custom_event';
import { AgentTurn } from './agent_turn';
import { ConversationDateDivider } from './conversation_date_divider';
import { ThreadParentMessage } from './thread_parent_message';
import { ThreadStartedDivider } from './thread_started_divider';
import type { TimelineItem } from './types';
import { itemDate, showsDateDivider, spaceBefore } from './timeline_layout';
import type { TimelineSpace } from './timeline_layout';

interface TimelineProps {
  items: TimelineItem[];
  agent?: AgentDefinition | null;
  parentConversationId?: string;
  conversationAttachments?: VersionedAttachment[];
  /** True while an answered prompt's resume is in flight; spins the last turn's avatar. */
  isResuming?: boolean;
  /** True while an execution is in flight in this conversation; passed to custom event renderers. */
  isStreaming?: boolean;
  /** Thread summaries for this parent conversation, keyed by thread id. */
  threadSummaries?: ReadonlyMap<string, Thread>;
  /** True while thread summaries are initially loading. */
  isThreadSummariesLoading?: boolean;
  isEmbeddedContext?: boolean;
}

const threadHeaderStyles =
  (isEmbeddedContext: boolean) =>
  ({ euiTheme }: UseEuiTheme) =>
    css`
      padding-block-start: ${isEmbeddedContext ? euiTheme.size.xs : euiTheme.size.l};
    `;

export const Timeline: React.FC<TimelineProps> = ({
  items,
  agent,
  parentConversationId,
  conversationAttachments,
  isResuming = false,
  isStreaming = false,
  threadSummaries,
  isThreadSummariesLoading = false,
  isEmbeddedContext = false,
}) => {
  // The resume spinner belongs to the last turn, which is not always the last item: an inline
  // attachment can follow it.
  const lastTurnIndex = useMemo(
    () => items.findLastIndex((item) => item.kind === 'agentTurn'),
    [items]
  );

  const { euiTheme } = useEuiTheme();
  const { size } = euiTheme;
  const actionsBlockHeight = `calc(${size.xs} + ${size.s} + ${size.l})`;
  const marginForSpace = (space: TimelineSpace): string =>
    space === 'xlWithoutActions' ? `calc(${size.xl} + ${actionsBlockHeight})` : size[space];

  return (
    <>
      <EuiFlexGroup direction="column" gutterSize="none">
        {items.map((item, index) => {
          const space = spaceBefore(items[index - 1], item);
          const showDivider = showsDateDivider(items, index);
          let content: React.ReactNode;
          switch (item.kind) {
            case 'threadStarted':
              content = (
                <EuiFlexGroup
                  direction="column"
                  gutterSize="l"
                  css={threadHeaderStyles(isEmbeddedContext)}
                >
                  {parentConversationId && item.event.data.cut_event_id && (
                    <ThreadParentMessage
                      parentConversationId={parentConversationId}
                      cutEventId={item.event.data.cut_event_id}
                      agent={agent}
                    />
                  )}
                  <ThreadStartedDivider event={item.event} />
                </EuiFlexGroup>
              );
              break;
            case 'userMessage':
              content = (
                <UserMessageEvent
                  event={item.event}
                  isPending={item.isPending}
                  steerState={item.steerState}
                  attachmentRefs={item.attachmentRefs}
                  conversationAttachments={conversationAttachments}
                />
              );
              break;
            case 'agentMessage':
              content = <SubagentReportEvent event={item.event} />;
              break;
            case 'threadCreated':
              content = (
                <ThreadCreatedEvent
                  event={item.event}
                  summary={threadSummaries?.get(item.event.data.conversation_id)}
                  isSummaryLoading={isThreadSummariesLoading}
                />
              );
              break;
            case 'agentTurn':
              content = (
                <AgentTurn
                  item={item}
                  agent={agent}
                  conversationAttachments={conversationAttachments}
                  isResuming={isResuming && index === lastTurnIndex}
                  isLatest={index === lastTurnIndex}
                />
              );
              break;
            case 'attachment':
              content = (
                <AttachmentEvent item={item} conversationAttachments={conversationAttachments} />
              );
              break;
            case 'customEvent':
              content = <CustomEvent item={item} isStreaming={isStreaming} />;
              break;
            default:
              content = null;
          }
          return (
            <React.Fragment key={item.key}>
              {showDivider && (
                <ConversationDateDivider
                  date={itemDate(item)}
                  css={css`
                    margin-block: ${
                        space === 'xlWithoutActions'
                          ? `calc(${size.l} + ${actionsBlockHeight})`
                          : size.l
                      }
                      ${size.base};
                  `}
                />
              )}
              <EuiFlexItem
                grow={false}
                css={css`
                  margin-block-start: ${showDivider || !space ? 0 : marginForSpace(space)};
                `}
                data-timeline-item-key={item.key}
              >
                {content}
              </EuiFlexItem>
            </React.Fragment>
          );
        })}
      </EuiFlexGroup>
      {/* Spacing after the last item so its text is not cut off by the scroll mask */}
      <EuiSpacer size="l" />
    </>
  );
};

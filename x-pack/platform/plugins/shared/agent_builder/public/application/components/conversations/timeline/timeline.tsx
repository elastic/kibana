/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useMemo } from 'react';
import { EuiFlexGroup, EuiFlexItem, EuiSpacer } from '@elastic/eui';
import moment from 'moment';
import type { AgentDefinition, VersionedAttachment } from '@kbn/agent-builder-common';
import type { ThreadSummary } from '../../../../../common/http_api/conversations';
import { UserMessageEvent } from './items/user_message_event';
import { SubagentReportEvent } from './items/subagent_report_event';
import { ThreadCreatedEvent } from './items/thread_created_event';
import { AttachmentEvent } from './items/attachment_event';
import { CustomEvent } from './items/custom_event';
import { AgentTurn } from './agent_turn';
import { ConversationDateDivider } from './conversation_date_divider';
import { ThreadStartedDivider } from './thread_started_divider';
import type { TimelineItem } from './types';

interface TimelineProps {
  items: TimelineItem[];
  agent?: AgentDefinition | null;
  conversationAttachments?: VersionedAttachment[];
  /** True while an answered prompt's resume is in flight; spins the last turn's avatar. */
  isResuming?: boolean;
  /** True while an execution is in flight in this conversation; passed to custom event renderers. */
  isStreaming?: boolean;
  /** Thread summaries for this parent conversation, keyed by thread id. */
  threadSummaries?: ReadonlyMap<string, ThreadSummary>;
  /** True while thread summaries are initially loading. */
  isThreadSummariesLoading?: boolean;
}

const itemDate = (item: TimelineItem): string =>
  item.kind === 'agentTurn' ? item.startedAt : item.event.created_at;

export const Timeline: React.FC<TimelineProps> = ({
  items,
  agent,
  conversationAttachments,
  isResuming = false,
  isStreaming = false,
  threadSummaries,
  isThreadSummariesLoading = false,
}) => {
  const startsNewDateGroup = (index: number): boolean => {
    const previous = items[index - 1];
    return !previous || !moment(itemDate(items[index])).isSame(moment(itemDate(previous)), 'day');
  };

  // The resume spinner belongs to the last turn, which is not always the last item: an inline
  // attachment can follow it.
  const lastTurnIndex = useMemo(
    () => items.findLastIndex((item) => item.kind === 'agentTurn'),
    [items]
  );

  return (
    <>
      <EuiFlexGroup direction="column" gutterSize="l">
        {items.map((item, index) => {
          if (item.kind === 'threadStarted') {
            return (
              <EuiFlexItem key={item.key} grow={false} data-timeline-item-key={item.key}>
                <ThreadStartedDivider event={item.event} />
              </EuiFlexItem>
            );
          }
          const showDivider = startsNewDateGroup(index);
          let content: React.ReactNode;
          switch (item.kind) {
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
              {showDivider && <ConversationDateDivider date={itemDate(item)} />}
              <EuiFlexItem grow={false} data-timeline-item-key={item.key}>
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

/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiBadge,
  EuiButtonIcon,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormErrorText,
  EuiPopover,
  EuiText,
  EuiToolTip,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { ActionBadge } from './action_badge';
import { i18n } from '@kbn/i18n';
import { useQuery, useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import {
  AGENTIC_INVESTIGATIONS_API_VERSION,
  INVESTIGATIONS_TAGS_URL,
  normalizeTag,
  type InvestigationTagCounts,
} from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useUpdateInvestigationTags } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { investigationQueryKeys } from '../../../../investigations/query_keys';

const evidenceFor = (tag: string, evidence: string[] | undefined): string | undefined =>
  evidence?.find((line) => line.startsWith(`${tag} <- `))?.slice(tag.length + 4);

/**
 * The tags of one investigation: what people filter by. Any tag can be added; team and service
 * tags follow the team:name convention. Suggested tags are Nightshift's guesses, waiting for a
 * person to add or dismiss them.
 */
export const InvestigationTagsEditor: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  const {
    services: { http, notifications },
  } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const canManage = useCanManageInvestigations();
  const { data } = useInvestigation(conversationId);
  const { mutateAsync, isLoading } = useUpdateInvestigationTags();
  const [isAdding, setIsAdding] = useState(false);
  const [error, setError] = useState<string>();

  const tags = data?.metadata.tags ?? [];
  const suggested = data?.metadata.suggested_tags ?? [];
  const evidence = data?.metadata.tag_evidence;

  // Tags already used elsewhere, offered while typing so people reuse the same spelling.
  const { data: known } = useQuery({
    queryKey: [...investigationQueryKeys.all, 'tag-counts'],
    enabled: isAdding,
    queryFn: () =>
      http.get<InvestigationTagCounts>(INVESTIGATIONS_TAGS_URL, {
        version: AGENTIC_INVESTIGATIONS_API_VERSION,
      }),
  });
  const options: Array<EuiComboBoxOptionOption<string>> = (known?.tags ?? [])
    .map(({ tag }) => tag)
    .filter((tag) => !tags.includes(tag))
    .map((tag) => ({ label: tag }));

  const change = useCallback(
    async (body: { add?: string[]; remove?: string[] }) => {
      try {
        await mutateAsync({ investigationId: conversationId, body });
        await queryClient.invalidateQueries({ queryKey: investigationQueryKeys.all });
        return true;
      } catch (e) {
        notifications.toasts.addDanger({
          title: i18n.translate('xpack.agenticInvestigations.tags.updateError', {
            defaultMessage: 'Could not save the tags',
          }),
          text: (e as { body?: { message?: string } })?.body?.message,
        });
        return false;
      }
    },
    [conversationId, mutateAsync, notifications, queryClient]
  );

  const add = async (input: string) => {
    const result = normalizeTag(input);
    if ('error' in result) {
      setError(result.error);
      return;
    }
    setError(undefined);
    if (await change({ add: [result.tag] })) {
      setIsAdding(false);
    }
  };

  return (
    <div data-test-subj="investigationTagsEditor">
      <EuiFlexGroup gutterSize="xs" wrap responsive={false} alignItems="center">
        {tags.map((tag) => {
          const source = evidenceFor(tag, evidence);
          const badge = canManage ? (
            <EuiBadge
              color="hollow"
              data-test-subj={`investigationTag-${tag}`}
              iconType="cross"
              iconSide="right"
              iconOnClick={() => {
                void change({ remove: [tag] });
              }}
              iconOnClickAriaLabel={i18n.translate('xpack.agenticInvestigations.tags.removeAria', {
                defaultMessage: 'Remove tag {tag}',
                values: { tag },
              })}
            >
              {tag}
            </EuiBadge>
          ) : (
            <EuiBadge color="hollow" data-test-subj={`investigationTag-${tag}`}>
              {tag}
            </EuiBadge>
          );
          return (
            <EuiFlexItem grow={false} key={tag}>
              {source ? <EuiToolTip content={source}>{badge}</EuiToolTip> : badge}
            </EuiFlexItem>
          );
        })}
        {suggested.map((tag) => (
          <EuiFlexItem grow={false} key={`suggested-${tag}`}>
            <EuiToolTip
              content={[
                i18n.translate('xpack.agenticInvestigations.tags.suggested', {
                  defaultMessage: 'Suggested tag',
                }),
                evidenceFor(tag, evidence),
              ]
                .filter(Boolean)
                .join(': ')}
            >
              <ActionBadge
                dashed
                testSubj={`investigationSuggestedTag-${tag}`}
                onClick={canManage ? () => void change({ add: [tag] }) : undefined}
                onClickAriaLabel={i18n.translate('xpack.agenticInvestigations.tags.confirmAria', {
                  defaultMessage: 'Add suggested tag {tag}',
                  values: { tag },
                })}
                onRemove={canManage ? () => void change({ remove: [tag] }) : undefined}
                removeAriaLabel={i18n.translate('xpack.agenticInvestigations.tags.dismissAria', {
                  defaultMessage: 'Dismiss suggested tag {tag}',
                  values: { tag },
                })}
              >
                {tag}
              </ActionBadge>
            </EuiToolTip>
          </EuiFlexItem>
        ))}
        {canManage ? (
          <EuiFlexItem grow={false}>
            <EuiPopover
              isOpen={isAdding}
              closePopover={() => {
                setIsAdding(false);
                setError(undefined);
              }}
              panelPaddingSize="s"
              button={
                <EuiButtonIcon
                  iconType="plusInCircle"
                  size="xs"
                  aria-label={i18n.translate('xpack.agenticInvestigations.tags.add', {
                    defaultMessage: 'Add tag',
                  })}
                  onClick={() => setIsAdding((current) => !current)}
                  data-test-subj="investigationTagsAdd"
                />
              }
            >
              <div
                css={css`
                  inline-size: 240px;
                `}
              >
                <EuiComboBox<string>
                  autoFocus
                  fullWidth
                  compressed
                  isLoading={isLoading}
                  singleSelection={{ asPlainText: true }}
                  aria-label={i18n.translate('xpack.agenticInvestigations.tags.inputAria', {
                    defaultMessage: 'New tag',
                  })}
                  placeholder={i18n.translate('xpack.agenticInvestigations.tags.placeholder', {
                    defaultMessage: 'Add a tag',
                  })}
                  options={options}
                  selectedOptions={[]}
                  onChange={([chosen]) => chosen && void add(chosen.label)}
                  onCreateOption={(input) => void add(input)}
                  customOptionText={i18n.translate('xpack.agenticInvestigations.tags.addOption', {
                    defaultMessage: 'Add tag {searchValue}',
                    values: { searchValue: '{searchValue}' },
                  })}
                  data-test-subj="investigationTagsInput"
                />
                {error ? <EuiFormErrorText>{error}</EuiFormErrorText> : null}
              </div>
            </EuiPopover>
          </EuiFlexItem>
        ) : tags.length === 0 && suggested.length === 0 ? (
          <EuiText size="s">—</EuiText>
        ) : null}
      </EuiFlexGroup>
    </div>
  );
};

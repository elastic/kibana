/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useCallback, useState } from 'react';
import {
  EuiBadge,
  EuiComboBox,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFormRow,
  EuiText,
  EuiToolTip,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { css } from '@emotion/react';
import { i18n } from '@kbn/i18n';
import { useQueryClient } from '@kbn/react-query';
import { useKibana } from '@kbn/kibana-react-plugin/public';
import type { CoreStart } from '@kbn/core/public';
import { normalizeTag } from '../../../../../common';
import { useInvestigation } from '../../../../investigations/hooks/use_investigation';
import { useUpdateInvestigationTags } from '../../../../investigations/hooks/use_investigations_api';
import { useCanManageInvestigations } from '../../../../investigations/hooks/use_can_manage_investigations';
import { investigationQueryKeys } from '../../../../investigations/query_keys';

const evidenceFor = (tag: string, evidence: string[] | undefined): string | undefined =>
  evidence?.find((line) => line.startsWith(`${tag} <- `))?.slice(tag.length + 4);

/**
 * Tags of one investigation. Applied tags are what filters match; suggested tags wait for a
 * person to add (confirm) or dismiss them, and say where they came from.
 */
export const InvestigationTagsEditor: React.FC<{ conversationId: string }> = ({
  conversationId,
}) => {
  const {
    services: { notifications },
  } = useKibana<CoreStart>();
  const queryClient = useQueryClient();
  const canManage = useCanManageInvestigations();
  const { data } = useInvestigation(conversationId);
  const { mutateAsync, isLoading } = useUpdateInvestigationTags();
  const [error, setError] = useState<string>();

  const tags = data?.metadata.tags ?? [];
  const suggested = data?.metadata.suggested_tags ?? [];
  const evidence = data?.metadata.tag_evidence;

  const change = useCallback(
    async (body: { add?: string[]; remove?: string[] }) => {
      try {
        await mutateAsync({ investigationId: conversationId, body });
        await queryClient.invalidateQueries({ queryKey: investigationQueryKeys.all });
      } catch (e) {
        const message = (e as { body?: { message?: string } })?.body?.message;
        notifications.toasts.addDanger({
          title: i18n.translate('xpack.agenticInvestigations.tags.updateError', {
            defaultMessage: 'Unable to update the tags',
          }),
          text: message,
        });
      }
    },
    [conversationId, mutateAsync, notifications, queryClient]
  );

  if (!canManage && tags.length === 0 && suggested.length === 0) {
    return null;
  }

  const selected: Array<EuiComboBoxOptionOption<string>> = tags.map((tag) => ({ label: tag }));

  return (
    <EuiFormRow
      label={i18n.translate('xpack.agenticInvestigations.tags.label', { defaultMessage: 'Tags' })}
      isInvalid={error !== undefined}
      error={error}
      fullWidth
      data-test-subj="investigationTagsEditor"
    >
      <>
        <EuiComboBox<string>
          fullWidth
          compressed
          isDisabled={!canManage}
          isLoading={isLoading}
          placeholder={i18n.translate('xpack.agenticInvestigations.tags.placeholder', {
            defaultMessage: 'Add a tag, for example team:search',
          })}
          selectedOptions={selected}
          options={suggested.map((tag) => ({ label: tag }))}
          onCreateOption={(input) => {
            const result = normalizeTag(input);
            if ('error' in result) {
              setError(result.error);
              return;
            }
            setError(undefined);
            void change({ add: [result.tag] });
          }}
          onChange={(next) => {
            setError(undefined);
            const nextTags = next.map(({ label }) => label);
            const removed = tags.filter((tag) => !nextTags.includes(tag));
            const added = nextTags.filter((tag) => !tags.includes(tag));
            void change({ add: added, remove: removed });
          }}
          customOptionText="Add {searchValue}"
          data-test-subj="investigationTagsComboBox"
        />
        {suggested.length > 0 ? (
          <EuiFlexGroup gutterSize="xs" wrap responsive={false} alignItems="center">
            <EuiFlexItem grow={false}>
              <EuiText size="xs" color="subdued">
                {i18n.translate('xpack.agenticInvestigations.tags.suggested', {
                  defaultMessage: 'Suggested',
                })}
              </EuiText>
            </EuiFlexItem>
            {suggested.map((tag) => (
              <EuiFlexItem grow={false} key={tag}>
                <EuiToolTip content={evidenceFor(tag, evidence)}>
                  <EuiBadge
                    color="hollow"
                    css={css`
                      border-style: dashed;
                    `}
                    data-test-subj={`investigationSuggestedTag-${tag}`}
                    onClick={() => void change({ add: [tag] })}
                    onClickAriaLabel={i18n.translate(
                      'xpack.agenticInvestigations.tags.confirmAria',
                      { defaultMessage: 'Add suggested tag {tag}', values: { tag } }
                    )}
                    iconType="cross"
                    iconSide="right"
                    iconOnClick={() => void change({ remove: [tag] })}
                    iconOnClickAriaLabel={i18n.translate(
                      'xpack.agenticInvestigations.tags.dismissAria',
                      { defaultMessage: 'Dismiss suggested tag {tag}', values: { tag } }
                    )}
                  >
                    {tag}
                  </EuiBadge>
                </EuiToolTip>
              </EuiFlexItem>
            ))}
          </EuiFlexGroup>
        ) : null}
      </>
    </EuiFormRow>
  );
};

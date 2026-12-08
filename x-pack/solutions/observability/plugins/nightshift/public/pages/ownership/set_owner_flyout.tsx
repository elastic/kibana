/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiFlexGroup,
  EuiFlexItem,
  EuiFlyout,
  EuiFlyoutBody,
  EuiFlyoutHeader,
  EuiFormRow,
  EuiText,
  EuiTitle,
  useGeneratedHtmlId,
} from '@elastic/eui';
import { isAccepted } from '@kbn/nightshift-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { useOwnershipApiActions, useOwnershipTeams } from '../../data/ownership/use_ownership_api';
import { PopoverSelect } from '../knowledge/popover_select';
import { FIELD_LABELS } from './to_confirm';

/** A service seen in the data that nobody has recorded: pick its owner and save it as known. */
export const SetOwnerFlyout = ({
  name,
  exists = false,
  onClose,
}: {
  name: string;
  /** The service already has a record (it was opened once): set its owner instead of creating it. */
  exists?: boolean;
  onClose: () => void;
}) => {
  const titleId = useGeneratedHtmlId();
  const { data } = useOwnershipTeams();
  const { createService, patchService } = useOwnershipApiActions();
  const [team, setTeam] = useState<string>();
  const teams = (data?.teams ?? []).filter(({ status }) => isAccepted(status));
  return (
    <EuiFlyout
      onClose={onClose}
      size="s"
      ownFocus={false}
      aria-labelledby={titleId}
      data-test-subj="nightshiftSetOwnerFlyout"
    >
      <EuiFlyoutHeader hasBorder>
        <EuiTitle size="s">
          <h2 id={titleId}>
            {i18n.translate('xpack.nightshift.setOwner.title', {
              defaultMessage: 'Set owner of {name}',
              values: { name },
            })}
          </h2>
        </EuiTitle>
      </EuiFlyoutHeader>
      <EuiFlyoutBody>
        <EuiText size="s" color="subdued">
          <p>
            {i18n.translate('xpack.nightshift.setOwner.hint', {
              defaultMessage: 'It is in service.name in your data, and has no owner yet.',
            })}
          </p>
        </EuiText>
        <EuiFormRow label={FIELD_LABELS.owner} fullWidth>
          <PopoverSelect<string>
            fullWidth
            options={teams.map(({ slug, name: label }) => ({ value: slug, label }))}
            value={team}
            prefix={team ? undefined : FIELD_LABELS.owner}
            onChange={setTeam}
            testSubject="nightshiftSetOwnerTeam"
          />
        </EuiFormRow>
        <EuiFlexGroup gutterSize="s" responsive={false}>
          <EuiFlexItem grow={false}>
            <EuiButton
              size="s"
              fill
              isDisabled={!team}
              isLoading={createService.isLoading || patchService.isLoading}
              data-test-subj="nightshiftSetOwnerSave"
              onClick={async () => {
                try {
                  if (exists) {
                    await patchService.mutateAsync({ id: name, body: { team } });
                  } else {
                    await createService.mutateAsync({ name, team });
                  }
                  onClose();
                } catch {
                  // The write's toast says what failed; the form stays open.
                }
              }}
            >
              {i18n.translate('xpack.nightshift.setOwner.save', { defaultMessage: 'Save' })}
            </EuiButton>
          </EuiFlexItem>
          <EuiFlexItem grow={false}>
            <EuiButtonEmpty size="s" onClick={onClose}>
              {i18n.translate('xpack.nightshift.setOwner.cancel', { defaultMessage: 'Cancel' })}
            </EuiButtonEmpty>
          </EuiFlexItem>
        </EuiFlexGroup>
      </EuiFlyoutBody>
    </EuiFlyout>
  );
};

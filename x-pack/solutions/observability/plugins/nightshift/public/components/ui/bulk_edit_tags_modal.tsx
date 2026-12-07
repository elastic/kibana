/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiButtonEmpty,
  EuiComboBox,
  EuiFormRow,
  EuiModal,
  EuiModalBody,
  EuiModalFooter,
  EuiModalHeader,
  EuiModalHeaderTitle,
  EuiText,
  type EuiComboBoxOptionOption,
} from '@elastic/eui';
import { normalizeTag } from '@kbn/agentic-investigations-plugin/common';
import { i18n } from '@kbn/i18n';
import React, { useMemo, useState } from 'react';
import { useFetchInvestigationTags } from '../../data/investigations/use_fetch_investigation_tags';
import type { TagChange } from '../../data/investigations/use_update_investigation_tags';

interface BulkEditTagsModalProps {
  count: number;
  onApply: (change: TagChange) => Promise<unknown>;
  onClose: () => void;
}

type TagOption = EuiComboBoxOptionOption<string>;

const toOptions = (tags: string[]): TagOption[] => tags.map((tag) => ({ label: tag }));

/**
 * Adds and removes tags on the selected investigations. Typed tags are checked against the same
 * rules the server applies (key:value, known keys, aliases) before anything is sent.
 */
export const BulkEditTagsModal = ({ count, onApply, onClose }: BulkEditTagsModalProps) => {
  const { tags: knownTags } = useFetchInvestigationTags();
  const [add, setAdd] = useState<TagOption[]>([]);
  const [remove, setRemove] = useState<TagOption[]>([]);
  const [addError, setAddError] = useState<string>();
  const [isApplying, setIsApplying] = useState(false);

  const suggestions = useMemo(() => toOptions(knownTags.map(({ tag }) => tag)), [knownTags]);

  const handleCreateAdd = (input: string) => {
    const result = normalizeTag(input);
    if ('error' in result) {
      setAddError(result.error);
      return;
    }
    setAddError(undefined);
    setAdd((current) =>
      current.some(({ label }) => label === result.tag)
        ? current
        : [...current, { label: result.tag }]
    );
  };

  const canApply = (add.length > 0 || remove.length > 0) && !isApplying;

  return (
    <EuiModal onClose={onClose} data-test-subj="nightshiftBulkEditTagsModal">
      <EuiModalHeader>
        <EuiModalHeaderTitle>
          {i18n.translate('xpack.nightshift.tags.bulkTitle', {
            defaultMessage:
              'Edit tags on {count, plural, one {# investigation} other {# investigations}}',
            values: { count },
          })}
        </EuiModalHeaderTitle>
      </EuiModalHeader>
      <EuiModalBody>
        <EuiFormRow
          label={i18n.translate('xpack.nightshift.tags.bulkAdd', { defaultMessage: 'Add tags' })}
          helpText={i18n.translate('xpack.nightshift.tags.bulkAddHelp', {
            defaultMessage: 'Type key:value, for example team:search, then press Enter.',
          })}
          isInvalid={addError !== undefined}
          error={addError}
          fullWidth
        >
          <EuiComboBox<string>
            fullWidth
            placeholder="team:search"
            options={suggestions}
            selectedOptions={add}
            onChange={(selected) => {
              setAddError(undefined);
              setAdd(selected);
            }}
            onCreateOption={handleCreateAdd}
            customOptionText="Add {searchValue}"
            data-test-subj="nightshiftBulkEditTagsAdd"
          />
        </EuiFormRow>
        <EuiFormRow
          label={i18n.translate('xpack.nightshift.tags.bulkRemove', {
            defaultMessage: 'Remove tags',
          })}
          fullWidth
        >
          <EuiComboBox<string>
            fullWidth
            options={suggestions}
            selectedOptions={remove}
            onChange={setRemove}
            data-test-subj="nightshiftBulkEditTagsRemove"
          />
        </EuiFormRow>
        {canApply ? (
          <EuiText size="s" color="subdued" data-test-subj="nightshiftBulkEditTagsPreview">
            {[
              add.length > 0 ? `+ ${add.map(({ label }) => label).join(', ')}` : undefined,
              remove.length > 0 ? `− ${remove.map(({ label }) => label).join(', ')}` : undefined,
            ]
              .filter(Boolean)
              .join('   ')}
          </EuiText>
        ) : null}
      </EuiModalBody>
      <EuiModalFooter>
        <EuiButtonEmpty onClick={onClose}>
          {i18n.translate('xpack.nightshift.tags.bulkCancel', { defaultMessage: 'Cancel' })}
        </EuiButtonEmpty>
        <EuiButton
          fill
          isDisabled={!canApply}
          isLoading={isApplying}
          data-test-subj="nightshiftBulkEditTagsApply"
          onClick={async () => {
            setIsApplying(true);
            await onApply({
              add: add.map(({ label }) => label),
              remove: remove.map(({ label }) => label),
            });
            setIsApplying(false);
            onClose();
          }}
        >
          {i18n.translate('xpack.nightshift.tags.bulkApply', { defaultMessage: 'Apply' })}
        </EuiButton>
      </EuiModalFooter>
    </EuiModal>
  );
};

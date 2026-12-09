/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButtonEmpty,
  EuiCodeBlock,
  EuiCopy,
  EuiFlexGroup,
  EuiFlexItem,
  EuiSpacer,
  EuiTab,
  EuiTabs,
  EuiText,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import React, { useState } from 'react';
import { ApiInstructions, type ApiTarget } from './api_flyout';

export type EditTab = 'form' | 'api' | 'code';

/** The tabs of an edit view: the form, the API instructions for this record, and it as code. */
export const EditTabs = ({
  tab,
  onChange,
  testSubject,
  withForm = true,
}: {
  tab: EditTab;
  onChange: (tab: EditTab) => void;
  testSubject: string;
  /** Without the form (fields are edited in place): API and As code only. */
  withForm?: boolean;
}) => (
  <EuiTabs size="s" bottomBorder={false} data-test-subj={`${testSubject}Tabs`}>
    {(
      [
        ['form', i18n.translate('xpack.nightshift.editTabs.form', { defaultMessage: 'Form' })],
        ['api', i18n.translate('xpack.nightshift.editTabs.api', { defaultMessage: 'API' })],
        ['code', i18n.translate('xpack.nightshift.editTabs.code', { defaultMessage: 'As code' })],
      ] as const
    )
      .filter(([id]) => withForm || id !== 'form')
      .map(([id, label]) => (
        <EuiTab
          key={id}
          isSelected={tab === id}
          onClick={() => onChange(id)}
          data-test-subj={`${testSubject}Tab-${id}`}
        >
          {label}
        </EuiTab>
      ))}
  </EuiTabs>
);

/** The API tab: the same instructions as the list's "Manage with the API", for this record. */
export const ApiTab = ({ target }: { target: ApiTarget }) => <ApiInstructions target={target} />;

/** The As code tab: the record as a YAML template to copy, and one line on applying it. */
export const AsCodeTab = ({ yaml, testSubject }: { yaml: string; testSubject: string }) => (
  <div data-test-subj={`${testSubject}AsCode`}>
    <EuiText size="s">
      <p>
        {i18n.translate('xpack.nightshift.editTabs.codeNote', {
          defaultMessage:
            'Keep this in your repo and apply it with the API (the same calls as the API tab) or ask an agent to apply it.',
        })}
      </p>
    </EuiText>
    <EuiSpacer size="s" />
    <EuiFlexGroup justifyContent="flexEnd" responsive={false} gutterSize="none">
      <EuiFlexItem grow={false}>
        <EuiCopy textToCopy={yaml}>
          {(copy) => (
            <EuiButtonEmpty
              size="xs"
              iconType="copy"
              onClick={copy}
              data-test-subj={`${testSubject}CopyYaml`}
            >
              {i18n.translate('xpack.nightshift.editTabs.copy', { defaultMessage: 'Copy' })}
            </EuiButtonEmpty>
          )}
        </EuiCopy>
      </EuiFlexItem>
    </EuiFlexGroup>
    <EuiCodeBlock
      language="yaml"
      fontSize="s"
      paddingSize="s"
      whiteSpace="pre"
      data-test-subj={`${testSubject}Yaml`}
    >
      {yaml}
    </EuiCodeBlock>
  </div>
);

/**
 * A record's API and its YAML, in place of the flyout's body ("Manage with the API", "View as
 * code"); its fields are edited in place on Overview, so there is no form here. Done goes back.
 */
export const RecordCodeView = ({
  initialTab,
  target,
  yaml,
  testSubject,
  onDone,
}: {
  initialTab: Exclude<EditTab, 'form'>;
  target: ApiTarget;
  yaml: string;
  testSubject: string;
  onDone: () => void;
}) => {
  const [tab, setTab] = useState<EditTab>(initialTab);
  return (
    <div data-test-subj={`${testSubject}Code`}>
      <EuiFlexGroup alignItems="center" justifyContent="spaceBetween" responsive={false}>
        <EuiFlexItem grow={false}>
          <EditTabs tab={tab} onChange={setTab} testSubject={testSubject} withForm={false} />
        </EuiFlexItem>
        <EuiFlexItem grow={false}>
          <EuiButtonEmpty size="s" onClick={onDone} data-test-subj={`${testSubject}Done`}>
            {i18n.translate('xpack.nightshift.editTabs.done', { defaultMessage: 'Done' })}
          </EuiButtonEmpty>
        </EuiFlexItem>
      </EuiFlexGroup>
      <EuiSpacer size="m" />
      {tab === 'api' ? (
        <ApiTab target={target} />
      ) : (
        <AsCodeTab yaml={yaml} testSubject={testSubject} />
      )}
    </div>
  );
};

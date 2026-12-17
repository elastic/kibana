/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiEmptyPrompt,
  EuiFlexGroup,
  EuiFlexItem,
  EuiIcon,
  EuiLoadingSpinner,
  EuiPanel,
  EuiSpacer,
  EuiText,
  EuiTitle,
} from '@elastic/eui';
import { css } from '@emotion/react';
import type { UseEuiTheme } from '@elastic/eui';
// The package entry also exports `getTestRegistry`, which imports `@rjsf/validator-ajv8`. Ajv
// compiles schemas with `new Function`, so the form imports the form component alone.
import Form from '@rjsf/core/lib/components/Form.js';
import type { IChangeEvent } from '@rjsf/core';
import type { ErrorSchema } from '@rjsf/utils';
import React, { useCallback, useEffect, useMemo, useState } from 'react';
import ReactDOM from 'react-dom';
import type { CoreStart, HttpSetup, IHttpFetchError } from '@kbn/core/public';
import { useMemoCss } from '@kbn/css-utils/public/use_memo_css';
import { i18n } from '@kbn/i18n';
import { KbnDangerCallout } from '@kbn/ui-callout';
import type {
  WorkflowFormDefinition,
  WorkflowFormSubmitErrorAttributes,
} from '@kbn/workflows/common/forms';
import type { WorkflowFormTarget } from '../../common';
import { getWorkflowFormApiRequest, parseWorkflowFormLocation } from '../../common';
import { ElasticWordmark } from './elastic_wordmark';
import { toFormSchema, toFormUiSchema } from './form_schema';
import type { WorkflowFormData } from './form_validator';
import { FormValidator, toErrorSchema } from './form_validator';
import type { FormContext } from './form_templates';
import { formTemplates } from './form_templates';
import { formWidgets } from './form_widgets';

type LoadState =
  | { status: 'loading' }
  | { status: 'not_found' }
  // A limit or a network error: the link can still work.
  | { status: 'failed' }
  | { status: 'ready'; definition: WorkflowFormDefinition };

// Two sentences, so each one starts its own line.
export const PHISHING_NOTICE_AUTHOR = i18n.translate('workflowsForms.phishingNotice.author', {
  defaultMessage: 'A user of this Elastic deployment made this form, not Elastic.',
});

export const PHISHING_NOTICE_WARNING = i18n.translate('workflowsForms.phishingNotice.warning', {
  defaultMessage: 'Do not use it to send passwords or sensitive personal information.',
});

const POWERED_BY = i18n.translate('workflowsForms.poweredBy', {
  defaultMessage: 'Powered by',
});

const SUBMIT_FAILED_MESSAGE = i18n.translate('workflowsForms.submitFailed', {
  defaultMessage: 'The form was not sent. Try again later.',
});

const getSubmitIssues = (
  error: unknown
): WorkflowFormSubmitErrorAttributes['issues'] | undefined => {
  const { body } = error as IHttpFetchError<{ attributes?: WorkflowFormSubmitErrorAttributes }>;
  return body?.attributes?.issues;
};

// A form answers every miss with 404. A resume form link that is wrong, used, or expired gets 404
// too, a step that has no form gets 400, and a license without workflows gets 403. None of them
// works on a retry.
const LINK_UNAVAILABLE_STATUSES: ReadonlySet<number> = new Set([400, 403, 404]);

const isLinkUnavailable = (error: unknown): boolean => {
  const status = (error as IHttpFetchError).response?.status;
  return status !== undefined && LINK_UNAVAILABLE_STATUSES.has(status);
};

const ignoreValidationErrors = (): void => {};

const componentStyles = {
  form: ({ euiTheme }: UseEuiTheme) =>
    css({
      display: 'flex',
      flexDirection: 'column',
      boxSizing: 'border-box',
      minHeight: '100vh',
      padding: `${euiTheme.size.xxl} ${euiTheme.size.base}`,
      background: euiTheme.colors.body,
    }),
  column: css({
    width: '100%',
    maxWidth: 640,
    // The free space above and below a short form centers it in the window.
    margin: 'auto',
  }),
  notice: css({
    maxWidth: 440,
    margin: '0 auto',
    textWrap: 'balance',
  }),
  // Keeps the line breaks of a multi-line message, such as a YAML block scalar.
  description: css({ whiteSpace: 'pre-wrap' }),
};

/**
 * The heading, form, and the outcome of a submit, for a workflow form or the external input form
 * of a `waitForInput` step.
 */
export const FormApp = ({
  http,
  target,
}: {
  http: HttpSetup;
  target: WorkflowFormTarget | undefined;
}) => {
  const styles = useMemoCss(componentStyles);
  const [loadState, setLoadState] = useState<LoadState>({ status: 'loading' });
  const [formData, setFormData] = useState<WorkflowFormData>({});
  const [serverErrors, setServerErrors] = useState<ErrorSchema>();
  const [submitError, setSubmitError] = useState<string>();
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [isSubmitted, setIsSubmitted] = useState(false);
  const [loadAttempt, setLoadAttempt] = useState(0);

  const apiRequest = useMemo(() => target && getWorkflowFormApiRequest(target), [target]);

  useEffect(() => {
    if (!apiRequest) {
      setLoadState({ status: 'not_found' });
      return;
    }
    let isMounted = true;
    http
      .get<WorkflowFormDefinition>(apiRequest.path, { query: apiRequest.query })
      .then((definition) => isMounted && setLoadState({ status: 'ready', definition }))
      .catch(
        (error) =>
          isMounted && setLoadState({ status: isLinkUnavailable(error) ? 'not_found' : 'failed' })
      );
    return () => {
      isMounted = false;
    };
  }, [http, apiRequest, loadAttempt]);

  const definition = loadState.status === 'ready' ? loadState.definition : undefined;
  const inputs = definition?.inputs;
  const schema = useMemo(() => toFormSchema(inputs), [inputs]);
  const validator = useMemo(() => new FormValidator(inputs), [inputs]);
  const uiSchema = useMemo(() => toFormUiSchema(inputs, definition?.ui), [inputs, definition?.ui]);

  const formContext = useMemo<FormContext>(() => ({ isSubmitting }), [isSubmitting]);

  const onSubmit = useCallback(
    async ({ formData: submitted }: IChangeEvent<WorkflowFormData>) => {
      if (!apiRequest) {
        return;
      }
      setIsSubmitting(true);
      setSubmitError(undefined);
      setServerErrors(undefined);
      try {
        await http.post(apiRequest.path, {
          query: apiRequest.query,
          body: JSON.stringify(submitted ?? {}),
        });
        setIsSubmitted(true);
      } catch (error) {
        const issues = getSubmitIssues(error);
        if (issues) {
          setServerErrors(toErrorSchema(issues));
        } else if (isLinkUnavailable(error)) {
          // The link went offline, was used, or expired after the form loaded.
          setLoadState({ status: 'not_found' });
        } else {
          setSubmitError(SUBMIT_FAILED_MESSAGE);
        }
      } finally {
        setIsSubmitting(false);
      }
    },
    [http, apiRequest]
  );

  let content: React.ReactNode;
  if (loadState.status === 'loading') {
    content = <EuiLoadingSpinner size="xl" />;
  } else if (loadState.status === 'not_found') {
    content = (
      <EuiEmptyPrompt
        iconType="warning"
        title={
          <h1>
            {i18n.translate('workflowsForms.notFoundTitle', {
              defaultMessage: 'Form not available',
            })}
          </h1>
        }
        body={
          <p>
            {i18n.translate('workflowsForms.notFoundBody', {
              defaultMessage:
                'This form does not exist or is offline. Ask the person who shared the link for a new one.',
            })}
          </p>
        }
      />
    );
  } else if (loadState.status === 'failed') {
    content = (
      <EuiEmptyPrompt
        iconType="warning"
        data-test-subj="workflowFormLoadFailed"
        title={
          <h1>
            {i18n.translate('workflowsForms.loadFailedTitle', {
              defaultMessage: 'The form could not load',
            })}
          </h1>
        }
        body={
          <p>
            {i18n.translate('workflowsForms.loadFailedBody', {
              defaultMessage: 'Wait a moment, then try again.',
            })}
          </p>
        }
        actions={
          <EuiButton
            onClick={() => {
              setLoadState({ status: 'loading' });
              setLoadAttempt((attempt) => attempt + 1);
            }}
          >
            {i18n.translate('workflowsForms.loadFailedRetry', { defaultMessage: 'Try again' })}
          </EuiButton>
        }
      />
    );
  } else if (isSubmitted) {
    content = (
      <EuiEmptyPrompt
        iconType="checkCircleFill"
        iconColor="success"
        data-test-subj="workflowFormSubmitted"
        title={
          <h1>
            {i18n.translate('workflowsForms.submittedTitle', {
              defaultMessage: 'Your submission was received',
            })}
          </h1>
        }
        body={
          <p>
            {i18n.translate('workflowsForms.submittedBody', {
              defaultMessage: 'You can close this window.',
            })}
          </p>
        }
      />
    );
  } else {
    content = (
      <>
        <EuiTitle size="m">
          <h1 data-test-subj="workflowFormTitle">{loadState.definition.title}</h1>
        </EuiTitle>
        {loadState.definition.description && (
          <>
            <EuiSpacer size="s" />
            <EuiText color="subdued" data-test-subj="workflowFormDescription">
              <p css={styles.description}>{loadState.definition.description}</p>
            </EuiText>
          </>
        )}
        <EuiSpacer size="l" />
        {submitError && (
          <>
            <KbnDangerCallout announceOnMount size="s" title={submitError} />
            <EuiSpacer size="m" />
          </>
        )}
        <Form
          schema={schema}
          uiSchema={uiSchema}
          formData={formData}
          validator={validator}
          widgets={formWidgets}
          templates={formTemplates}
          extraErrors={serverErrors}
          onChange={({ formData: changed }) => setFormData(changed ?? {})}
          onSubmit={onSubmit}
          // The fields show the errors. Without a handler, RJSF logs each failed check.
          onError={ignoreValidationErrors}
          disabled={isSubmitting}
          formContext={formContext}
          showErrorList={false}
          focusOnFirstError
          noHtml5Validate
          // A `const` choice is an option, not a default: start with nothing selected.
          experimental_defaultFormStateBehavior={{ constAsDefaults: 'never' }}
          omitExtraData
          liveOmit
        />
      </>
    );
  }

  return (
    <div css={styles.form}>
      <div css={styles.column}>
        <EuiPanel paddingSize="xl" hasBorder>
          {content}
        </EuiPanel>
        {/* Outside the panel, so no author text or `ui` option can hide, move, or restyle it. */}
        <EuiSpacer size="m" />
        <EuiText
          size="xs"
          color="subdued"
          textAlign="center"
          css={styles.notice}
          data-test-subj="workflowFormNotice"
        >
          <p>
            {PHISHING_NOTICE_AUTHOR}
            <br />
            {PHISHING_NOTICE_WARNING}
          </p>
        </EuiText>
        <EuiSpacer size="m" />
        <EuiFlexGroup
          justifyContent="center"
          alignItems="center"
          gutterSize="s"
          responsive={false}
          data-test-subj="workflowFormPoweredBy"
        >
          <EuiText size="xs" color="subdued">
            <span>{POWERED_BY}</span>
          </EuiText>
          <EuiFlexItem grow={false}>
            <EuiFlexGroup alignItems="center" gutterSize="xs" responsive={false}>
              <EuiIcon type="logoElastic" size="l" aria-hidden={true} />
              <ElasticWordmark />
            </EuiFlexGroup>
          </EuiFlexItem>
        </EuiFlexGroup>
      </div>
    </div>
  );
};

/**
 * Mounts the form app. The server checked the form secret or the resume token in the URL before it
 * served the app.
 */
export const renderFormApp = (coreStart: CoreStart, element: HTMLElement): (() => void) => {
  const target = parseWorkflowFormLocation(
    coreStart.http.basePath.remove(window.location.pathname),
    window.location.search
  );
  ReactDOM.render(
    coreStart.rendering.addContext(<FormApp http={coreStart.http} target={target} />),
    element
  );
  return () => ReactDOM.unmountComponentAtNode(element);
};

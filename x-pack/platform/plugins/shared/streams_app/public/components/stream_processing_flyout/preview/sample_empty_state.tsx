/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import {
  EuiButton,
  EuiCode,
  EuiEmptyPrompt,
  EuiSpacer,
  EuiText,
  type EuiEmptyPromptProps,
} from '@elastic/eui';
import { i18n } from '@kbn/i18n';
import { FormattedMessage } from '@kbn/i18n-react';
import type { UnitPreviewSampleElsewhere } from '@kbn/streams-plugin/common';
import React from 'react';
import type { UnitSignal } from '../../../services/unit_pipeline';
import type { LocatedDiagnostics } from '../../../services/unit_preview/preview_node';
import {
  PREVIEW_FAILURE_KIND,
  type PreviewDiagnostic,
} from '../../../services/unit_preview_client/preview_failure';
import { ROUTING_SIGNAL_LABELS } from '../../stream_routing_flyout/signal_labels';
import { SAMPLE_EMPTY_REASON } from './state_management/unit_sample_machine';

/** What the pane shows in place of the table, and why. */
export const SAMPLE_EMPTY_VIEW = {
  /** The node is not in the unit as sent, so there is nothing to ask for. */
  notConnected: 'notConnected',
  /** The user may not sample. */
  cannotSample: 'cannotSample',
  /** A signal the preview cannot show yet. */
  unsupported: 'unsupported',
  ...SAMPLE_EMPTY_REASON,
  ...PREVIEW_FAILURE_KIND,
} as const;

export type SampleEmptyView =
  | {
      kind:
        | typeof SAMPLE_EMPTY_VIEW.notConnected
        | typeof SAMPLE_EMPTY_VIEW.cannotSample
        | typeof SAMPLE_EMPTY_VIEW.forbidden
        | typeof SAMPLE_EMPTY_VIEW.notFound
        | typeof SAMPLE_EMPTY_VIEW.tooLarge
        | typeof SAMPLE_EMPTY_VIEW.busy
        | typeof SAMPLE_EMPTY_VIEW.notAvailable
        | typeof SAMPLE_EMPTY_VIEW.notConfigured
        | typeof SAMPLE_EMPTY_VIEW.aborted;
    }
  | {
      kind:
        | typeof SAMPLE_EMPTY_VIEW.unsupported
        | typeof SAMPLE_EMPTY_VIEW.notProvisioned
        | typeof SAMPLE_EMPTY_VIEW.noData;
      signal: UnitSignal;
    }
  | { kind: typeof SAMPLE_EMPTY_VIEW.budget; scanned: number }
  | {
      kind: typeof SAMPLE_EMPTY_VIEW.elsewhere;
      scanned: number;
      elsewhere: UnitPreviewSampleElsewhere[];
    }
  | { kind: typeof SAMPLE_EMPTY_VIEW.rejectedDraft; diagnostics: LocatedDiagnostics }
  | { kind: typeof SAMPLE_EMPTY_VIEW.refused | typeof SAMPLE_EMPTY_VIEW.failed; detail?: string };

/** Where records went, in the words of one `elsewhere` entry. Its fields are all optional. */
const describeElsewhere = ({
  count,
  pipeline,
  route,
  step,
  dropped,
  discarded,
  signal,
}: UnitPreviewSampleElsewhere): string => {
  if (typeof signal === 'string') {
    return i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.otherSignal', {
      defaultMessage: '{count, plural, one {# record is} other {# records are}} {signal}',
      values: { count, signal },
    });
  }
  if (discarded) {
    return i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.discarded', {
      defaultMessage:
        '{count, plural, one {# record was} other {# records were}} discarded, because no route matched',
      values: { count },
    });
  }
  if (dropped) {
    return typeof step === 'number'
      ? i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.droppedAtStep', {
          defaultMessage:
            '{count, plural, one {# record was} other {# records were}} dropped by step {step} before this node',
          values: { count, step: step + 1 },
        })
      : i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.dropped', {
          defaultMessage:
            '{count, plural, one {# record was} other {# records were}} dropped before this node',
          values: { count },
        });
  }
  if (typeof route === 'number') {
    return pipeline
      ? i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.routeOfPipeline', {
          defaultMessage:
            '{count, plural, one {# record} other {# records}} went to route {route} of {pipeline}',
          values: { count, route: route + 1, pipeline },
        })
      : i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.route', {
          defaultMessage: '{count, plural, one {# record} other {# records}} went to route {route}',
          values: { count, route: route + 1 },
        });
  }
  return i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.other', {
    defaultMessage: '{count, plural, one {# record} other {# records}} went elsewhere',
    values: { count },
  });
};

/** The diagnostics of a draft that does not compile, under a title. Nothing when there are none. */
export function DiagnosticList({
  title,
  diagnostics,
  testSubj,
}: {
  title: string;
  diagnostics: PreviewDiagnostic[];
  testSubj: string;
}) {
  if (diagnostics.length === 0) {
    return null;
  }
  return (
    <EuiText size="s" textAlign="left" data-test-subj={testSubj}>
      <h4>{title}</h4>
      <ul>
        {diagnostics.map(({ code, message }, index) => (
          <li key={`${code}-${index}`}>
            {code ? (
              <>
                <EuiCode>{code}</EuiCode>{' '}
              </>
            ) : null}
            {message}
          </li>
        ))}
      </ul>
    </EuiText>
  );
}

interface PromptContent {
  iconType: EuiEmptyPromptProps['iconType'];
  color?: EuiEmptyPromptProps['color'];
  title: string;
  body?: React.ReactNode;
  /** Whether asking again can help. */
  canRetry: boolean;
}

const detailBody = (text: string, detail: string | undefined): React.ReactNode => (
  <>
    <p>{text}</p>
    {detail ? (
      <p>
        <EuiCode>{detail}</EuiCode>
      </p>
    ) : null}
  </>
);

const getContent = (view: SampleEmptyView): PromptContent => {
  switch (view.kind) {
    case SAMPLE_EMPTY_VIEW.notConnected:
      return {
        iconType: 'linkSlash',
        title: i18n.translate('xpack.streams.processingFlyout.preview.notConnected.title', {
          defaultMessage: 'Not connected yet',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.notConnected.body', {
          defaultMessage:
            'Connect this node to preview it. Records are sampled on the path from a source to a destination, and this node is not on one yet.',
        }),
        canRetry: false,
      };
    case SAMPLE_EMPTY_VIEW.cannotSample:
    case SAMPLE_EMPTY_VIEW.forbidden:
      return {
        iconType: 'lock',
        title: i18n.translate('xpack.streams.processingFlyout.preview.cannotSample.title', {
          defaultMessage: 'You cannot preview records',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.cannotSample.body', {
          defaultMessage:
            'Sampling records needs the privilege to manage Streams, and you can only view them. Ask your administrator for access.',
        }),
        canRetry: false,
      };
    case SAMPLE_EMPTY_VIEW.unsupported:
      return {
        iconType: 'table',
        title: i18n.translate('xpack.streams.processingFlyout.preview.unsupported.title', {
          defaultMessage: '{signal} are not supported yet',
          values: { signal: ROUTING_SIGNAL_LABELS[view.signal] },
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.unsupported.body', {
          defaultMessage: 'The preview shows logs, docs and traces for now.',
        }),
        canRetry: false,
      };
    case SAMPLE_EMPTY_VIEW.notProvisioned:
      return {
        iconType: 'rocket',
        title: i18n.translate('xpack.streams.processingFlyout.preview.notProvisioned.title', {
          defaultMessage: 'Deploy the unit to preview live data',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.notProvisioned.body', {
          defaultMessage:
            'The unit cannot receive {signal} yet. Save the map, send data, and refresh.',
          values: { signal: ROUTING_SIGNAL_LABELS[view.signal].toLowerCase() },
        }),
        canRetry: true,
      };
    case SAMPLE_EMPTY_VIEW.noData:
      return {
        iconType: 'document',
        title: i18n.translate('xpack.streams.processingFlyout.preview.noData.title', {
          defaultMessage: 'No data to sample',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.noData.body', {
          defaultMessage:
            'The unit can receive {signal} but holds none right now. Check that your source sends data, and refresh.',
          values: { signal: ROUTING_SIGNAL_LABELS[view.signal].toLowerCase() },
        }),
        canRetry: true,
      };
    case SAMPLE_EMPTY_VIEW.budget:
      return {
        iconType: 'clock',
        title: i18n.translate('xpack.streams.processingFlyout.preview.budget.title', {
          defaultMessage: 'No records found so far',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.budget.body', {
          defaultMessage:
            'The preview read {scanned, plural, one {# record} other {# records}} and none of them reaches this node. It stopped before it had read all the data.',
          values: { scanned: view.scanned },
        }),
        canRetry: true,
      };
    case SAMPLE_EMPTY_VIEW.elsewhere:
      return {
        iconType: 'branch',
        title: i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.title', {
          defaultMessage: 'No records reach this node',
        }),
        body: (
          <>
            <p>
              {i18n.translate('xpack.streams.processingFlyout.preview.elsewhere.body', {
                defaultMessage:
                  'The preview read all the data held for the unit, {scanned, plural, one {# record} other {# records}}, and the draft sends it all elsewhere.',
                values: { scanned: view.scanned },
              })}
            </p>
            {view.elsewhere.length > 0 ? (
              <EuiText size="s" textAlign="left" data-test-subj="streamsSamplePreviewElsewhereList">
                <ul>
                  {view.elsewhere.map((entry, index) => (
                    <li key={index}>{describeElsewhere(entry)}</li>
                  ))}
                </ul>
              </EuiText>
            ) : null}
          </>
        ),
        canRetry: true,
      };
    case SAMPLE_EMPTY_VIEW.rejectedDraft: {
      const { inNode, elsewhere } = view.diagnostics;
      return {
        iconType: 'warning',
        color: 'warning',
        title: i18n.translate('xpack.streams.processingFlyout.preview.rejectedDraft.title', {
          defaultMessage: 'The map does not compile',
        }),
        body: (
          <>
            <p>
              {inNode.length > 0
                ? i18n.translate(
                    'xpack.streams.processingFlyout.preview.rejectedDraft.inNodeBody',
                    {
                      defaultMessage: 'Fix this node to preview its records.',
                    }
                  )
                : i18n.translate(
                    'xpack.streams.processingFlyout.preview.rejectedDraft.elsewhereBody',
                    {
                      defaultMessage:
                        'The problem is not in this node. Fix it on the map to preview records here.',
                    }
                  )}
            </p>
            <DiagnosticList
              title={i18n.translate(
                'xpack.streams.processingFlyout.preview.rejectedDraft.inNodeTitle',
                { defaultMessage: 'In this node' }
              )}
              diagnostics={inNode}
              testSubj="streamsSamplePreviewDiagnosticsInNode"
            />
            {inNode.length > 0 && elsewhere.length > 0 ? <EuiSpacer size="m" /> : null}
            <DiagnosticList
              title={i18n.translate(
                'xpack.streams.processingFlyout.preview.rejectedDraft.elsewhereTitle',
                { defaultMessage: 'Elsewhere on the map' }
              )}
              diagnostics={elsewhere}
              testSubj="streamsSamplePreviewDiagnosticsElsewhere"
            />
          </>
        ),
        canRetry: true,
      };
    }
    case SAMPLE_EMPTY_VIEW.refused:
      return {
        iconType: 'warning',
        color: 'warning',
        title: i18n.translate('xpack.streams.processingFlyout.preview.refused.title', {
          defaultMessage: 'The preview refused this request',
        }),
        body: detailBody(
          i18n.translate('xpack.streams.processingFlyout.preview.refused.body', {
            defaultMessage: 'This node cannot be previewed as it is.',
          }),
          view.detail
        ),
        canRetry: true,
      };
    case SAMPLE_EMPTY_VIEW.notFound:
      return {
        iconType: 'magnify',
        title: i18n.translate('xpack.streams.processingFlyout.preview.notFound.title', {
          defaultMessage: 'The preview does not know this unit',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.notFound.body', {
          defaultMessage: 'Reload the page. If it happens again, the unit may have been removed.',
        }),
        canRetry: true,
      };
    case SAMPLE_EMPTY_VIEW.tooLarge:
      return {
        iconType: 'warning',
        color: 'warning',
        title: i18n.translate('xpack.streams.processingFlyout.preview.tooLarge.title', {
          defaultMessage: 'The map is too large to preview',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.tooLarge.body', {
          defaultMessage: 'The preview takes a configuration of up to 4 MB.',
        }),
        canRetry: false,
      };
    case SAMPLE_EMPTY_VIEW.busy:
      return {
        iconType: 'clock',
        title: i18n.translate('xpack.streams.processingFlyout.preview.busy.title', {
          defaultMessage: 'The preview is busy',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.busy.body', {
          defaultMessage: 'Too many previews are running for this project. Try again in a moment.',
        }),
        canRetry: true,
      };
    case SAMPLE_EMPTY_VIEW.notAvailable:
      return {
        iconType: 'clock',
        title: i18n.translate('xpack.streams.processingFlyout.preview.notAvailable.title', {
          defaultMessage: 'The preview is not available yet',
        }),
        body: i18n.translate('xpack.streams.processingFlyout.preview.notAvailable.body', {
          defaultMessage: 'The preview service cannot sample records yet.',
        }),
        canRetry: false,
      };
    case SAMPLE_EMPTY_VIEW.notConfigured:
      return {
        iconType: 'gear',
        title: i18n.translate('xpack.streams.processingFlyout.preview.notConfigured.title', {
          defaultMessage: 'The preview is not configured',
        }),
        body: (
          <FormattedMessage
            id="xpack.streams.processingFlyout.preview.notConfigured.body"
            defaultMessage="Kibana has no preview service to ask. It is set with {setting}."
            values={{ setting: <EuiCode>xpack.streams.preview.url</EuiCode> }}
          />
        ),
        canRetry: false,
      };
    case SAMPLE_EMPTY_VIEW.failed:
    case SAMPLE_EMPTY_VIEW.aborted:
      return {
        iconType: 'error',
        color: 'danger',
        title: i18n.translate('xpack.streams.processingFlyout.preview.failed.title', {
          defaultMessage: 'Unable to load sample records',
        }),
        body: detailBody(
          i18n.translate('xpack.streams.processingFlyout.preview.failed.body', {
            defaultMessage: 'The preview service could not be reached or failed.',
          }),
          view.kind === SAMPLE_EMPTY_VIEW.failed ? view.detail : undefined
        ),
        canRetry: true,
      };
  }
};

/** The message the pane shows when it has no records to show, with a retry when asking again can help. */
export function SampleEmptyState({
  view,
  onRetry,
}: {
  view: SampleEmptyView;
  onRetry?: () => void;
}) {
  const { iconType, color = 'plain', title, body, canRetry } = getContent(view);
  return (
    <EuiEmptyPrompt
      iconType={iconType}
      color={color}
      titleSize="xs"
      title={<h3>{title}</h3>}
      body={body}
      actions={
        canRetry && onRetry ? (
          <EuiButton
            size="s"
            iconType="refresh"
            onClick={onRetry}
            data-test-subj="streamsSamplePreviewRetry"
          >
            {i18n.translate('xpack.streams.processingFlyout.preview.retry', {
              defaultMessage: 'Refresh',
            })}
          </EuiButton>
        ) : undefined
      }
      data-test-subj={`streamsSamplePreviewEmpty-${view.kind}`}
    />
  );
}

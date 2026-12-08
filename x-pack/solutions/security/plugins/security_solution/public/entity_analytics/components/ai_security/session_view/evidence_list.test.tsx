/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import React, { useState } from 'react';
import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@kbn/react-query';
import { readSourceRecordApi } from '../policies/policies_api';
import { EvidenceList, type EvidenceItem } from './evidence_list';
import { getEvidenceFacts } from './evidence_record';

jest.mock('../policies/policies_api', () => ({ readSourceRecordApi: jest.fn() }));
jest.mock('../../../../common/lib/kibana', () => ({
  useKibana: () => ({ services: { http: {} } }),
}));
jest.mock('../../../../common/hooks/use_space_id', () => ({ useSpaceId: () => 'demo' }));
jest.mock('../../../../common/components/formatted_date', () => ({
  PreferenceFormattedDate: ({ value }: { value: Date }) => <>{value.toISOString()}</>,
}));

const read = jest.mocked(readSourceRecordApi);

const process: EvidenceItem = {
  key: 'process:a',
  kind: 'process',
  icon: 'commandLine',
  what: 'Process',
  source: 'Elastic Defend',
  record: { index: 'logs-endpoint.events.process-demo', id: 'doc-1' },
  label: 'Process aws',
  note: 'Matched to this tool call by its command text',
  tags: [{ label: 'Matched by command text' }],
};
const file: EvidenceItem = {
  ...process,
  key: 'file:a',
  kind: 'file',
  what: 'File',
  record: { index: 'logs-endpoint.events.file-demo', id: 'doc-2' },
  label: 'File',
  note: undefined,
  tags: undefined,
};

const processSource = {
  '@timestamp': '2026-12-07T04:23:33.698Z',
  process: {
    command_line: 'aws s3 rm s3://example-bucket --recursive',
    executable: '/usr/bin/aws',
    parent: { name: 'bash' },
    pid: 16595,
  },
  host: { name: 'ci-build-01' },
};

const Harness = ({ items, onOpen = jest.fn() }: { items: EvidenceItem[]; onOpen?: jest.Mock }) => {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  const [client] = useState(() => new QueryClient());
  return (
    <QueryClientProvider client={client}>
      <EvidenceList
        items={items}
        openKeys={open}
        onToggle={(key, isOpen) =>
          setOpen((current) => {
            const next = new Set(current);
            if (isOpen) next.add(key);
            else next.delete(key);
            return next;
          })
        }
        onOpen={onOpen}
      />
    </QueryClientProvider>
  );
};

const row = (name: RegExp) => screen.getByRole('button', { name });

beforeEach(() => {
  jest.clearAllMocks();
  read.mockResolvedValue({ found: true, index: 'i', id: 'd', source: processSource });
});

describe('EvidenceList', () => {
  it('opens and closes a row by click, and reads its record once however often it opens', async () => {
    render(<Harness items={[process]} />);
    const button = row(/Show the record: Process aws/);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(read).not.toHaveBeenCalled();

    fireEvent.click(button);
    expect(await screen.findByText('/usr/bin/aws')).toBeInTheDocument();
    expect(button).toHaveAttribute('aria-expanded', 'true');

    fireEvent.click(button);
    expect(button).toHaveAttribute('aria-expanded', 'false');
    fireEvent.click(button);
    expect(await screen.findByText('/usr/bin/aws')).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(1);
  });

  it('opens and closes a row from the keyboard and keeps focus on it', async () => {
    const user = userEvent.setup();
    render(<Harness items={[process]} />);
    const button = row(/Show the record: Process aws/);
    await user.tab();
    expect(button).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(await screen.findByText('/usr/bin/aws')).toBeInTheDocument();
    expect(button).toHaveFocus();
    await user.keyboard(' ');
    expect(button).toHaveAttribute('aria-expanded', 'false');
    expect(button).toHaveFocus();
  });

  it('lets more than one row stay open, each with its own read', async () => {
    read.mockImplementation(async (_http, ref) => ({
      found: true,
      index: 'i',
      id: ref.id,
      source: ref.id === 'doc-2' ? { file: { path: '/tmp/agent-kit.tar.gz' } } : processSource,
    }));
    render(<Harness items={[process, file]} />);
    fireEvent.click(row(/Process aws/));
    fireEvent.click(row(/Show the record: File/));
    expect(await screen.findByText('/usr/bin/aws')).toBeInTheDocument();
    expect(await screen.findByText('/tmp/agent-kit.tar.gz')).toBeInTheDocument();
    expect(read).toHaveBeenCalledTimes(2);
  });

  it('says what a fact the record lacks is, and what a tag means', async () => {
    render(<Harness items={[process]} />);
    fireEvent.click(row(/Process aws/));
    expect(await screen.findByText('Working directory')).toBeInTheDocument();
    // the working directory, the operating system user and the process's own parent command line are missing
    expect(screen.getAllByText('Not recorded').length).toBeGreaterThanOrEqual(2);
    expect(screen.getByText('Matched to this tool call by its command text')).toBeInTheDocument();
  });

  it('shows the whole record behind a toggle that starts closed, and the way to the document flyout', async () => {
    const onOpen = jest.fn();
    render(<Harness items={[process]} onOpen={onOpen} />);
    fireEvent.click(row(/Process aws/));
    const toggle = await screen.findByTestId('aiEvidenceShowFull');
    expect(screen.queryByTestId('aiEvidenceFullRecord')).not.toBeInTheDocument();
    fireEvent.click(toggle);
    expect(screen.getByTestId('aiEvidenceFullRecord')).toHaveTextContent('"command_line"');

    fireEvent.click(screen.getByTestId('aiEvidenceOpenDocument'));
    expect(onOpen).toHaveBeenCalledWith(expect.anything(), process.record);
  });

  it('never opens the document flyout from the row itself', async () => {
    const onOpen = jest.fn();
    render(<Harness items={[process]} onOpen={onOpen} />);
    fireEvent.click(row(/Process aws/));
    await screen.findByText('/usr/bin/aws');
    expect(onOpen).not.toHaveBeenCalled();
  });

  it('reads a record that is gone differently from a failed read', async () => {
    read.mockResolvedValueOnce({ found: false, index: 'i', id: 'd' });
    const { unmount } = render(<Harness items={[process]} />);
    fireEvent.click(row(/Process aws/));
    expect(await screen.findByText('This record is no longer in the source')).toBeInTheDocument();
    expect(screen.queryByTestId('aiEvidenceOpenDocument')).not.toBeInTheDocument();
    expect(screen.queryByTestId('aiEvidenceRetry')).not.toBeInTheDocument();
    unmount();

    read.mockRejectedValueOnce(new Error('boom'));
    render(<Harness items={[process]} />);
    fireEvent.click(row(/Process aws/));
    expect(await screen.findByText("The record couldn't be read")).toBeInTheDocument();
    expect(screen.queryByText('This record is no longer in the source')).not.toBeInTheDocument();
    expect(screen.getByTestId('aiEvidenceOpenDocument')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('aiEvidenceRetry'));
    await waitFor(() => expect(screen.getByText('/usr/bin/aws')).toBeInTheDocument());
  });
});

describe('getEvidenceFacts', () => {
  const values = (kind: Parameters<typeof getEvidenceFacts>[0], source: Record<string, unknown>) =>
    getEvidenceFacts(kind, source).map(({ title, value }) => [title, value === undefined]);

  it('lists the same facts for every record of a kind, in order', () => {
    expect(values('file', {}).map(([title]) => title)).toEqual([
      'Time',
      'What happened',
      'Path',
      'Process',
    ]);
    expect(values('cloudtrail', {}).map(([title]) => title)).toEqual([
      'Time',
      'Request',
      'Bucket and key',
      'Principal',
      'Source address',
      'Outcome',
    ]);
  });

  it('reads a connector call from the ChatGPT record, nested or flat', () => {
    const facts = getEvidenceFacts('tool_call', {
      '@timestamp': '2026-12-07T08:23:58.000Z',
      openai_chatgpt_enterprise: {
        custom_agents_log: {
          event_details: { connector_id: 'google_drive', action_name: 'write', status: 'success' },
        },
      },
      user: { email: 'contractor.kim@example.net' },
    });
    expect(facts.map(({ title }) => title)).toEqual([
      'Time',
      'Connector',
      'Action',
      'Status',
      'Account',
    ]);
    expect(facts.every(({ value }) => value !== undefined)).toBe(true);
  });

  it('gives a CloudTrail request its bucket and key from the resource', () => {
    const facts = getEvidenceFacts('cloudtrail', {
      event: { action: 'DeleteObjects', outcome: 'failure' },
      aws: {
        cloudtrail: {
          error_code: 'AccessDenied',
          flattened: { request_parameters: { bucketName: 'example-bucket' } },
          resources: [{ arn: 'arn:aws:s3:::example-bucket/releases/1.zip' }],
        },
      },
    });
    const render1 = (title: string) => {
      const value = facts.find((fact) => fact.title === title)?.value;
      return React.isValidElement(value) ? (value.props as { children: string }).children : value;
    };
    expect(render1('Bucket and key')).toBe('example-bucket/releases/1.zip');
    expect(render1('Outcome')).toBe('Failure (AccessDenied)');
  });
});

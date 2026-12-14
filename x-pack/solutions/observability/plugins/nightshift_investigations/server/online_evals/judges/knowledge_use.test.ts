/*
 * Copyright Elasticsearch B.V. and/or licensed to Elasticsearch B.V. under one
 * or more contributor license agreements. Licensed under the Elastic License
 * 2.0; you may not use this file except in compliance with the Elastic License
 * 2.0.
 */

import { loggingSystemMock } from '@kbn/core/server/mocks';
import type { EvidenceRound } from '@kbn/evals-plugin/server';
import type { BoundInferenceClient } from '@kbn/inference-common';
import {
  createDecisionTreeInfluenceJudge,
  createMemoryInfluenceJudge,
  createWikiPageInfluenceJudge,
  createWikiPagesReadJudge,
} from '@kbn/nightshift-investigation-evaluators';
import { collectKnowledgeReads } from './knowledge_reads';

const readers = { collectKnowledgeReads };
const decisionTreeInfluenceJudge = createDecisionTreeInfluenceJudge(readers);
const memoryInfluenceJudge = createMemoryInfluenceJudge(readers);
const wikiPageInfluenceJudge = createWikiPageInfluenceJudge(readers);
const wikiPagesReadJudge = createWikiPagesReadJudge(readers);

const view = (path: string, text: string, extra: object = {}) => ({
  tool_id: 'nightshift_sandbox_view_file',
  arguments: { file_path: path },
  result: [{ type: 'other', data: text, ...extra }],
});

const round = (answer: string, steps: EvidenceRound['steps'] = []): EvidenceRound => ({
  input: { message: 'Investigate the checkout latency alert' },
  steps,
  response: { message: answer },
});

const readTwoPages = (answer: string) =>
  round(answer, [
    view('/workspace/wiki/INDEX.md', 'index'),
    view('/workspace/wiki/services/checkout.md', 'Checkout depends on the payments-service.'),
    view('/workspace/wiki/services/checkout.md', 'Checkout depends on the payments-service.'),
    view('/workspace/wiki/runbooks/pool-exhaustion.md', 'Raise the pool_size_limit.'),
    view('/workspace/wiki/services/missing.md', 'No such file', { type: 'error' }),
    { tool_id: 'platform.core.search', arguments: { query: 'x' }, result: { hits: 1 } },
  ]);

describe('knowledge use judges', () => {
  const log = loggingSystemMock.createLogger();

  describe('nightshift_wiki_pages_read', () => {
    it('counts distinct pages and ignores the index, failed reads and other tools', async () => {
      const { scores } = await wikiPagesReadJudge.evaluate({ round: readTwoPages('a'), log });

      expect(scores).toEqual([
        expect.objectContaining({
          name: 'wiki_pages_read',
          score: 2,
          explanation: 'Number of distinct pages the agent read',
          metadata: {
            page_ids: ['wiki_service_checkout', 'wiki_runbook_pool-exhaustion'],
          },
        }),
      ]);
    });

    it('scores 0 when no page was read', async () => {
      const { scores } = await wikiPagesReadJudge.evaluate({ round: round('a'), log });

      expect(scores[0]).toEqual(expect.objectContaining({ score: 0 }));
    });
  });

  describe('nightshift_wiki_page_influence', () => {
    const judgeOutput = {
      items_steered: [
        '/workspace/wiki/services/checkout.md',
        '/workspace/wiki/services/checkout.md',
        ' ',
      ],
      influence: 2,
      influence_reasoning: 'The dependency note framed the search.',
      missed_influence: 1,
      missed_influence_reasoning: 'The pool-size advice went unused.',
    };

    it('sends the whole trace, ends with the scoring request, and scores from the reply', async () => {
      const chatComplete = jest.fn().mockResolvedValue({
        toolCalls: [{ function: { arguments: judgeOutput } }],
      });

      const { scores } = await wikiPageInfluenceJudge.evaluate({
        round: readTwoPages('The payments-service was slow.'),
        inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
        log,
      });

      const { system, messages, tools, toolChoice, metadata } = chatComplete.mock.calls[0][0];
      expect(system).toContain('Wiki pages');
      expect(toolChoice).toEqual({ function: 'score_wiki_page_influence' });
      expect(metadata.connectorTelemetry).toMatchObject({
        pluginId: 'nightshift_online_evals',
        productFeature: 'nightshift',
      });
      expect(Object.keys(tools)).toEqual(['score_wiki_page_influence']);

      // user task, then six tool calls each as an assistant call and a tool result, then the answer
      expect(messages).toHaveLength(1 + 6 * 2 + 1 + 1);
      expect(messages[0]).toEqual({
        role: 'user',
        content: 'Investigate the checkout latency alert',
      });
      expect(messages[1]).toEqual({
        role: 'assistant',
        content: null,
        toolCalls: [
          {
            toolCallId: 'call_1',
            function: {
              name: 'nightshift_sandbox_view_file',
              arguments: { file_path: '/workspace/wiki/INDEX.md' },
            },
          },
        ],
      });
      expect(messages[4]).toEqual({
        role: 'tool',
        name: 'nightshift_sandbox_view_file',
        toolCallId: 'call_2',
        response: { result: expect.stringContaining('Checkout depends on the payments-service.') },
      });
      expect(messages[13]).toEqual({
        role: 'assistant',
        content: 'The payments-service was slow.',
      });
      const closing = messages[14];
      expect(closing.role).toBe('user');
      // the model works from the trace; the opened pages are only counted, not listed to it
      expect(closing.content).toContain('score_wiki_page_influence');
      expect(closing.content).not.toContain('wiki_service_checkout');

      expect(scores).toEqual([
        {
          name: 'wiki_pages_steered',
          score: 1,
          label: '1/2 pages',
          explanation: 'Number of the pages opened that changed what the investigation did',
          metadata: { item_ids: ['/workspace/wiki/services/checkout.md'], items_opened: 2 },
        },
        {
          name: 'wiki_pages_steered_ratio',
          score: 0.5,
          label: '1/2 pages',
          explanation: 'Share of the pages opened that changed what the investigation did',
          metadata: { item_ids: ['/workspace/wiki/services/checkout.md'], items_opened: 2 },
        },
        {
          name: 'wiki_page_influence',
          score: 0.667,
          label: 'steering (2/3)',
          explanation: 'The dependency note framed the search.',
        },
        {
          name: 'wiki_page_missed_influence',
          score: 0.333,
          label: 'minor (1/3)',
          explanation: 'The pool-size advice went unused.',
          direction: 'minimize',
        },
      ]);
    });

    it('tells 2 of 2 pages from 2 of 20 apart with the ratio', async () => {
      const pageIds = Array.from({ length: 20 }, (_, index) => `page-${index}`);
      const chatComplete = jest.fn().mockResolvedValue({
        toolCalls: [
          {
            function: {
              arguments: {
                ...judgeOutput,
                items_steered: [
                  '/workspace/wiki/services/page-0.md',
                  '/workspace/wiki/services/page-1.md',
                ],
              },
            },
          },
        ],
      });

      const { scores } = await wikiPageInfluenceJudge.evaluate({
        round: round(
          'Found retry-budget-0 and retry-budget-1 exhausted.',
          pageIds.map((slug, index) =>
            view(`/workspace/wiki/services/${slug}.md`, `Watch retry-budget-${index}.`)
          )
        ),
        inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
        log,
      });

      const byName = Object.fromEntries(scores.map((score) => [score.name, score]));
      expect(byName.wiki_pages_steered).toEqual(
        expect.objectContaining({ score: 2, label: '2/20 pages' })
      );
      expect(byName.wiki_pages_steered_ratio).toEqual(
        expect.objectContaining({ score: 0.1, label: '2/20 pages' })
      );
    });

    it('asks the model even when nothing the page said is repeated later', async () => {
      const chatComplete = jest.fn().mockResolvedValue({
        toolCalls: [
          {
            function: {
              arguments: {
                ...judgeOutput,
                items_steered: ['/workspace/wiki/services/checkout.md'],
                influence: 2,
              },
            },
          },
        ],
      });

      const { scores } = await wikiPageInfluenceJudge.evaluate({
        round: round('The queue was full.', [
          view('/workspace/wiki/services/checkout.md', 'Check the queue before the pool.'),
          { tool_id: 'platform.core.search', arguments: { query: 'queue depth' }, result: {} },
        ]),
        inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
        log,
      });

      expect(chatComplete).toHaveBeenCalledTimes(1);
      expect(scores[0]).toEqual(expect.objectContaining({ name: 'wiki_pages_steered', score: 1 }));
    });

    it('is not applicable, and skips the model, when no page was read', async () => {
      const chatComplete = jest.fn();

      const result = await wikiPageInfluenceJudge.evaluate({
        round: round('a'),
        inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
        log,
      });

      expect(chatComplete).not.toHaveBeenCalled();
      expect(result).toEqual({
        scores: [],
        notApplicable: { reason: 'no Wiki pages were read' },
      });
    });

    it('counts a page that was printed before a later part of the command failed', async () => {
      const failedAfterPrinting = {
        tool_id: 'nightshift_sandbox_bash',
        arguments: {
          command:
            'cat /workspace/wiki/services/checkout.md | head -80; ls /workspace/wiki/runbooks | grep -i pool',
        },
        result: [
          {
            type: 'error',
            data: {
              message:
                'Command exited with code 1.\nstdout:\n---\ntitle: Service: Checkout\ndepends: payments-service\n---',
            },
          },
        ],
      };
      const chatComplete = jest.fn().mockResolvedValue({
        toolCalls: [
          {
            function: {
              arguments: {
                ...judgeOutput,
                items_steered: ['/workspace/wiki/services/checkout.md'],
              },
            },
          },
        ],
      });

      const { scores } = await wikiPageInfluenceJudge.evaluate({
        round: round('The payments-service was slow.', [failedAfterPrinting]),
        inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
        log,
      });

      expect(scores[0]).toEqual(expect.objectContaining({ score: 1, label: '1/1 page' }));
    });

    it('does not count a page when the failed command printed nothing', async () => {
      const result = await wikiPageInfluenceJudge.evaluate({
        round: round('answer', [
          {
            tool_id: 'nightshift_sandbox_bash',
            arguments: { command: 'grep -n nothing /workspace/wiki/services/checkout.md' },
            result: [
              {
                type: 'error',
                data: { message: 'Command exited with code 1.\nstdout:\n\nstderr:\n' },
              },
            ],
          },
        ]),
        inferenceClient: { chatComplete: jest.fn() } as unknown as BoundInferenceClient,
        log,
      });

      expect(result.notApplicable).toBeDefined();
    });

    it('counts the page that was printed when a same-named page in another folder is missing', async () => {
      const chatComplete = jest.fn().mockResolvedValue({
        toolCalls: [
          {
            function: {
              arguments: {
                ...judgeOutput,
                items_steered: ['/workspace/wiki/services/checkout.md'],
              },
            },
          },
        ],
      });

      const printedAndMissing = round('The payments-service was slow.', [
        {
          tool_id: 'nightshift_sandbox_bash',
          arguments: {
            command:
              'cat /workspace/wiki/runbooks/checkout.md /workspace/wiki/services/checkout.md',
          },
          result: [
            {
              type: 'error',
              data: {
                message:
                  'Command exited with code 1.\nstdout:\n---\ntitle: Service: Checkout\ndepends: payments-service\n---\nstderr:\ncat: /workspace/wiki/runbooks/checkout.md: No such file or directory',
              },
            },
          ],
        },
      ]);
      const { scores } = await wikiPageInfluenceJudge.evaluate({
        round: printedAndMissing,
        inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
        log,
      });

      // the page that printed is the one credited, not the runbook the output reports missing
      const read = await wikiPagesReadJudge.evaluate({ round: printedAndMissing, log });
      expect(read.scores[0]).toEqual(
        expect.objectContaining({ metadata: { page_ids: ['wiki_service_checkout'] } })
      );
      expect(scores[0]).toEqual(
        expect.objectContaining({
          label: '1/1 page',
          metadata: { item_ids: ['/workspace/wiki/services/checkout.md'], items_opened: 1 },
        })
      );
    });

    it('does not count a page the failed command reported missing', async () => {
      const result = await wikiPageInfluenceJudge.evaluate({
        round: round('answer', [
          {
            tool_id: 'nightshift_sandbox_bash',
            arguments: { command: 'cat /workspace/wiki/services/gone.md' },
            result: [
              {
                type: 'error',
                data: {
                  message: 'Command exited with code 1.\ncat: gone.md: No such file or directory',
                },
              },
            ],
          },
        ]),
        inferenceClient: { chatComplete: jest.fn() } as unknown as BoundInferenceClient,
        log,
      });

      expect(result.notApplicable).toBeDefined();
    });
  });

  it('does not count a page a command named when its output says the file is missing, even with exit code 0', async () => {
    const result = await wikiPageInfluenceJudge.evaluate({
      round: round('answer', [
        {
          tool_id: 'nightshift_sandbox_bash',
          arguments: { command: 'grep -h credential /workspace/wiki/alerts/gone.md | head -40' },
          result: [
            {
              type: 'other',
              data: {
                stdout: '',
                stderr: 'grep: /workspace/wiki/alerts/gone.md: No such file or directory',
              },
            },
          ],
        },
      ]),
      inferenceClient: { chatComplete: jest.fn() } as unknown as BoundInferenceClient,
      log,
    });

    expect(result.notApplicable).toBeDefined();
  });

  it('does not grade steering or decisive when the judge names no steering item', async () => {
    const chatComplete = jest.fn().mockResolvedValue({
      toolCalls: [
        {
          function: {
            arguments: {
              items_steered: [],
              influence: 3,
              influence_reasoning: 'It set the checks.',
              missed_influence: 0,
              missed_influence_reasoning: 'Nothing went unused.',
            },
          },
        },
      ],
    });

    const { scores } = await memoryInfluenceJudge.evaluate({
      round: round('answer', [view('/workspace/memories/gateway.md', 'Check the queue first.')]),
      inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
      log,
    });

    expect(scores.find(({ name }) => name === 'memory_influence')).toEqual(
      expect.objectContaining({
        score: 0.333,
        label: 'navigation (1/3)',
        explanation: expect.stringContaining('capped at navigation'),
      })
    );
  });

  describe('opened by a command', () => {
    it('does not count a page whose ./ path the output reports missing', async () => {
      const result = await wikiPageInfluenceJudge.evaluate({
        round: round('answer', [
          {
            tool_id: 'nightshift_sandbox_bash',
            arguments: {
              command: 'cat ./checkout.md | head -40',
              working_directory: '/workspace/wiki/services',
            },
            result: [
              {
                type: 'other',
                data: { stdout: '', stderr: 'cat: ./checkout.md: No such file or directory' },
              },
            ],
          },
        ]),
        inferenceClient: { chatComplete: jest.fn() } as unknown as BoundInferenceClient,
        log,
      });

      expect(result.notApplicable).toBeDefined();
    });

    const bash = (command: string, stdout: string) => ({
      tool_id: 'nightshift_sandbox_bash',
      arguments: { command },
      result: [{ type: 'other', data: { stdout } }],
    });
    const run = (steps: EvidenceRound['steps']) =>
      memoryInfluenceJudge.evaluate({
        round: round('answer', steps),
        inferenceClient: { chatComplete: jest.fn() } as unknown as BoundInferenceClient,
        log,
      });
    const runWithScore = (steps: EvidenceRound['steps']) =>
      memoryInfluenceJudge.evaluate({
        round: round('answer', steps),
        inferenceClient: {
          chatComplete: jest.fn().mockResolvedValue({
            toolCalls: [
              {
                function: {
                  arguments: {
                    items_steered: [],
                    influence: 1,
                    influence_reasoning: 'It only said where to look.',
                    missed_influence: 0,
                    missed_influence_reasoning: 'Nothing went unused.',
                  },
                },
              },
            ],
          }),
        } as unknown as BoundInferenceClient,
        log,
      });
    const runTree = (steps: EvidenceRound['steps']) =>
      decisionTreeInfluenceJudge.evaluate({
        round: round('answer', steps),
        inferenceClient: {
          chatComplete: jest.fn().mockResolvedValue({
            toolCalls: [
              {
                function: {
                  arguments: {
                    items_steered: [],
                    influence: 1,
                    influence_reasoning: 'It only named a source.',
                    missed_influence: 0,
                    missed_influence_reasoning: 'Nothing went unused.',
                  },
                },
              },
            ],
          }),
        } as unknown as BoundInferenceClient,
        log,
      });

    it('counts a memory whose lines a recursive search printed, and not a hit that is only a count', async () => {
      const chatComplete = jest.fn().mockResolvedValue({
        toolCalls: [
          {
            function: {
              arguments: {
                items_steered: [],
                influence: 1,
                influence_reasoning: 'It only said where to look.',
                missed_influence: 0,
                missed_influence_reasoning: 'Nothing went unused.',
              },
            },
          },
        ],
      });
      const { scores } = await memoryInfluenceJudge.evaluate({
        round: round('The gateway-5xx-rate is its usual baseline.', [
          bash(
            'grep -Rn baseline /workspace/memories',
            '/workspace/memories/gateway-5xx-baseline.md:3:Treat gateway-5xx-rate as a baseline.\n/workspace/memories/other.md:7'
          ),
        ]),
        inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
        log,
      });

      expect(scores[0]).toEqual(
        expect.objectContaining({ metadata: { item_ids: [], items_opened: 1 } })
      );
    });

    it('counts a memory printed by a search that ran from /workspace with a relative path', async () => {
      const { scores } = await runWithScore([
        {
          tool_id: 'nightshift_sandbox_bash',
          arguments: { command: 'grep -Rn baseline memories', working_directory: '/workspace' },
          result: [
            {
              type: 'other',
              data: { stdout: 'memories/gateway.md:3:Treat gateway-5xx-rate as a baseline.' },
            },
          ],
        },
      ]);

      expect(scores[0]).toEqual(
        expect.objectContaining({ metadata: { item_ids: [], items_opened: 1 } })
      );
    });

    it('keeps a page that printed when a different ./ file in the working directory is missing', async () => {
      const result = await wikiPageInfluenceJudge.evaluate({
        round: round('answer', [
          {
            tool_id: 'nightshift_sandbox_bash',
            arguments: {
              command: 'cat /workspace/wiki/services/checkout.md ./checkout.md',
              working_directory: '/workspace',
            },
            result: [
              {
                type: 'error',
                data: {
                  message:
                    'Command exited with code 1.\nstdout:\n---\ntitle: Checkout\n---\nstderr:\ncat: ./checkout.md: No such file or directory',
                },
              },
            ],
          },
        ]),
        inferenceClient: {
          chatComplete: jest.fn().mockResolvedValue({
            toolCalls: [
              {
                function: {
                  arguments: {
                    items_steered: [],
                    influence: 1,
                    influence_reasoning: 'It only said where to look.',
                    missed_influence: 0,
                    missed_influence_reasoning: 'Nothing went unused.',
                  },
                },
              },
            ],
          }),
        } as unknown as BoundInferenceClient,
        log,
      });

      expect(result.notApplicable).toBeUndefined();
    });

    it('does not count a page whose ./ path is missing after the command changed directory', async () => {
      const result = await wikiPageInfluenceJudge.evaluate({
        round: round('answer', [
          {
            tool_id: 'nightshift_sandbox_bash',
            arguments: {
              command: 'cd /workspace/wiki/services && cat ./checkout.md | head -40',
              working_directory: '/workspace',
            },
            result: [
              {
                type: 'other',
                data: { stdout: '', stderr: 'cat: ./checkout.md: No such file or directory' },
              },
            ],
          },
        ]),
        inferenceClient: { chatComplete: jest.fn() } as unknown as BoundInferenceClient,
        log,
      });

      expect(result.notApplicable).toBeDefined();
    });

    it('does not treat a command that only mentions grep as a second search', async () => {
      const { scores } = await runWithScore([
        {
          tool_id: 'nightshift_sandbox_bash',
          arguments: {
            command: 'cd memories && grep -Rn baseline . ; cd /tmp && echo grep',
            working_directory: '/workspace',
          },
          result: [
            {
              type: 'other',
              data: { stdout: './gateway.md:3:Treat gateway-5xx-rate as a baseline.' },
            },
          ],
        },
      ]);

      expect(scores[0]).toEqual(
        expect.objectContaining({ metadata: { item_ids: [], items_opened: 1 } })
      );
    });

    it('skips relative search hits when the searches ran in different directories', async () => {
      const result = await run([
        {
          tool_id: 'nightshift_sandbox_bash',
          arguments: {
            command: 'cd memories && grep -Rn baseline . ; cd ../scratch && grep -Rn baseline .',
            working_directory: '/workspace',
          },
          result: [
            {
              type: 'other',
              data: { stdout: './gateway.md:3:Treat gateway-5xx-rate as a baseline.' },
            },
          ],
        },
      ]);

      expect(result.notApplicable).toBeDefined();
    });

    it('resolves search hits against a directory the command changed into', async () => {
      const { scores } = await runWithScore([
        {
          tool_id: 'nightshift_sandbox_bash',
          arguments: {
            command: 'cd memories && grep -Rn baseline .',
            working_directory: '/workspace',
          },
          result: [
            {
              type: 'other',
              data: { stdout: './gateway.md:3:Treat gateway-5xx-rate as a baseline.' },
            },
          ],
        },
      ]);

      expect(scores[0]).toEqual(
        expect.objectContaining({ metadata: { item_ids: [], items_opened: 1 } })
      );
    });

    it('does not count a search hit outside the knowledge folders', async () => {
      const result = await runTree([
        bash(
          'grep -Rn baseline /workspace/scratch',
          '/workspace/scratch/decision_tree_gateway.md:3:baseline'
        ),
      ]);

      expect(result.notApplicable).toBeDefined();
    });

    it('does not count a search that only listed file names or counted hits', async () => {
      const result = await run([
        bash('grep -Rl baseline /workspace/memories', '/workspace/memories/gateway.md'),
        bash('grep -Rc baseline /workspace/memories', '/workspace/memories/gateway.md:4'),
      ]);

      expect(result.notApplicable).toBeDefined();
    });

    it('does not count a decision tree that was only listed', async () => {
      const result = await runTree([
        bash(
          'ls -l /workspace/decision-trees/decision_tree_slo-burn-rate.md',
          '-rw-r--r-- 1 u g 100 Jan 1 decision_tree_slo-burn-rate.md'
        ),
      ]);

      expect(result.notApplicable).toBeDefined();
    });

    it('counts a decision tree that was printed with cat', async () => {
      const result = await runTree([
        bash(
          'cat /workspace/decision-trees/decision_tree_slo-burn-rate.md',
          'flowchart TD: check slo_burn_rate first'
        ),
      ]);

      expect(result.notApplicable).toBeUndefined();
    });
  });

  describe.each([
    {
      judge: memoryInfluenceJudge,
      opened: view(
        '/workspace/memories/gateway-5xx-baseline.md',
        'Treat gateway-5xx-rate as a normal baseline.'
      ),
      id: '/workspace/memories/gateway-5xx-baseline.md',
      answer: 'The gateway-5xx-rate is its usual baseline.',
      names: [
        'memories_steered',
        'memories_steered_ratio',
        'memory_influence',
        'memory_missed_influence',
      ],
      notApplicable: 'no Semantic Memories were opened',
    },
    {
      judge: decisionTreeInfluenceJudge,
      opened: view(
        '/workspace/decision-trees/decision_tree_slo-burn-rate.md',
        'flowchart TD: check slo_burn_rate first'
      ),
      id: '/workspace/decision-trees/decision_tree_slo-burn-rate.md',
      answer: 'The slo_burn_rate was low-volume noise.',
      names: [
        'decision_trees_steered',
        'decision_trees_steered_ratio',
        'decision_tree_influence',
        'decision_tree_missed_influence',
      ],
      notApplicable: 'no Decision Trees were opened',
    },
  ])('$judge.name', ({ judge, opened, id, answer, names, notApplicable }) => {
    it('scores only the kind of item it judges, counting the steered ones by path', async () => {
      const chatComplete = jest.fn().mockResolvedValue({
        toolCalls: [
          {
            function: {
              arguments: {
                items_steered: [id],
                influence: 3,
                influence_reasoning: 'It set the checks.',
                missed_influence: 0,
                missed_influence_reasoning: 'Nothing went unused.',
              },
            },
          },
        ],
      });

      const { scores } = await judge.evaluate({
        round: round(answer, [view('/workspace/wiki/services/checkout.md', 'page'), opened]),
        inferenceClient: { chatComplete } as unknown as BoundInferenceClient,
        log,
      });

      expect(scores.map(({ name }) => name)).toEqual(names);
      expect(scores[0]).toEqual(
        expect.objectContaining({ score: 1, metadata: { item_ids: [id], items_opened: 1 } })
      );
      expect(scores[2]).toEqual(expect.objectContaining({ score: 1, label: 'decisive (3/3)' }));
    });

    it('is not applicable when none of its kind was opened', async () => {
      const result = await judge.evaluate({
        round: round('answer', [view('/workspace/wiki/services/checkout.md', 'page')]),
        inferenceClient: { chatComplete: jest.fn() } as unknown as BoundInferenceClient,
        log,
      });

      expect(result).toEqual({ scores: [], notApplicable: { reason: notApplicable } });
    });
  });
});

# Security evals evaluators

Code evaluators owned by Security and registered with the evals plugin by the Security Solution plugin at setup. Each folder under `src/` holds one evaluator with its tests; `src/round_text.ts` collects the text they all read from a round.

| Evaluator | What it checks |
| --- | --- |
| `security-skill-secret-scanner` | A secret-scanning skill run |
| `security-skill-prompt-injection` | A prompt-injection detection skill run |
| `security-skill-pii` | A PII detection skill run |
| `security-esql-compile` | Whether agent-written ES|QL compiles |
| `security-skill-index-resolves` | Whether a skill's index resolves |

Registration happens through `plugins.evals?.registerEvaluator` in the Security Solution `setup()` lifecycle, so the names are reserved and cannot be shadowed by a saved evaluator. The plugin itself lives in `x-pack/platform/plugins/shared/evals`; see its README for the evaluator contract.

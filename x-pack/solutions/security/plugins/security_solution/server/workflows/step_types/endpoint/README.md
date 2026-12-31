# Elastic Defend workflow steps

Server step definitions for Elastic Defend managed workflows. Every step in this
directory is a `security.*` custom step, shared by every Defend skill and workflow
that needs it.

## Conventions

Every step added under this directory follows these rules.

**Any-flag rule.** A step that more than one feature uses registers when
**any** consumer's feature flag is on. Each step group has one unit test per
consumer flag that asserts registration with only that flag on. There is no
Defend-shared flag: a new consumer ORs its own flag into the group.

**Generic steps.** Data steps take plain ids and options, return Defend
facts, and contain no skill-specific interpretation. A behaviour that only one
feature needs is an input option that is off by default. Interpretation
(health labels, caveats, envelopes, telemetry) lives in a feature-specific step,
never in a shared data step.

**Tech preview and additive change.** Every step declares
`stability: 'tech_preview'` and its description says the contract can change.
Output changes are additive where possible. Before a breaking change, search the
managed workflow definitions for the step type.

**Contracts mirror their source types.** An output field that has a source
type keeps that type's name and path as a subset (`HostInfo`, Fleet `Agent`,
`HostPolicyResponse`, the Fleet package info `item`, the Elasticsearch response).
Step-owned fields exist only where no source type exists (identity keys,
`status`, `truncation`, `unauthorized[]`, `unavailable[]`, counts, derived
flags). "Not reported" means the field is absent; `null` means a whole document
does not exist or was not read unless the output schema documents a field-level
meaning. Every output and every record is an object, so fields can be added at
any level. Closed vocabularies are documented as "may grow" and consumers handle
unknown values. A later field is one more path from the same type. An owner signs
off each step's id, inputs and outputs before the step leaves tech preview.

**Read through the step context (existing routes first).** Steps that read through
routes use `context.contextManager.callKibanaApi`; the route keeps its own authorization,
space check and cross-project search. Steps that read Elasticsearch directly
use `context.contextManager.getScopedEsClient()` as the invoking user. The
one exception is an internal-user ES client captured through a start-services
closure at registration time, passed in by the registering factory, never
imported from another plugin.

The `policies/` steps are `managed_only`: server validation rejects their use in
unmanaged workflows. Endpoint authorization still applies. They call shared PM
services in-process with
`context.contextManager.getFakeRequest()` and the execution space. PM keeps its
own access model, including Endpoint authorization, Fleet space scoping and
CPS/CCS read routing. No route returns the combined policy rollout evidence.
Policy domain failures return `status: error`, their error identity and bounded
details; they are not successful empty results.

**Degrade, do not crash.** A part that cannot be read (unauthorized, not found,
missing index) becomes a caveat or `unauthorized` / `unavailable` entry, and the
remaining parts still return.

## Directory layout

```text
endpoint/
├── artifacts/              # security.findEndpointArtifacts: exception-list reads
│   ├── contracts/          # zod schemas and enums shared with the public registry
│   ├── find/               # security.findEndpointArtifacts handler
│   └── steps/              # find step common definition
├── integration_knowledge/  # security.searchIntegrationKnowledge: .integration_knowledge grounding
├── policies/               # typed policy reads, change assessment and apply
├── response_actions/       # response action steps (security.isolateHost, security.releaseHost, security.killProcess, security.getRunningProcesses, security.getEndpointFile), registered on their own flag and, per step, on the `endpointResponseActions` product feature
│   ├── isolate_host/       # security.isolateHost handler
│   ├── get_file/           # security.getEndpointFile handler (retrieve one file per host)
│   ├── get_running_processes/ # security.getRunningProcesses handler (retrieve running processes)
│   ├── kill_process/       # security.killProcess handler (pid / entity_id target, optional kill_descendants)
│   ├── release_host/       # security.releaseHost handler
│   ├── shared/             # shared validation, dispatch, polling and outputs
│   ├── poll_settings.ts    # poll policy and attempt ceilings shared by response action steps
│   └── register_response_action_steps.ts
└── register_workflow_steps.ts
```

Response action steps change host state, so they follow the response action contract (shared
input/output schemas, status and error codes, and the `process_target` pid / entity_id rule under `common/.../endpoint/response_actions/`) instead of
the read-step rules above: one dispatch that is never retried, then a durable poll.

`hosts/` (resolve, diagnostics, inventory counts), `package/` (package status)
and `configuration_troubleshooting/` (finalize) land with the Automatic
Troubleshooting steps. Input/output schemas the handlers implement live in
`common/workflows/step_types/endpoint/`, shared with the public step registry in
`public/workflows/step_types/endpoint/steps.ts`. Shared envelope primitives
(`Truncation`, the budget constants) live in
`common/workflows/step_types/common/`.

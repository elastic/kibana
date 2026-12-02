# pubsubTaskManager

Runs the `at-least-once` consumers of the Kibana event bus (`core.pubsub`) as Task Manager tasks. Core stores the events and owns each consumer's cursor; this plugin only decides when a consumer reads its next batch.

Each consumer gets a task type, `pubsub:<consumer>`, and one task per topic it subscribes to. A task runs every 10 seconds, right away while a batch leaves events behind, and soon after an event is published on its topic.

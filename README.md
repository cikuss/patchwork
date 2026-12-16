# Patchwork

Patchwork is a framework-free autonomous dev team. Five agents run as separate processes, each with its own context window, history and memory file. They never call each other directly. The only coordination channel is an append-only message board at `shared/board.jsonl`.

The generated artifact is a small dependency-free Node.js CLI written into a run-specific workspace. The project deliberately does not use LangGraph, LangChain, the Claude Agent SDK or the OpenAI Agents SDK. It uses the Vercel AI SDK only to make one provider-neutral model call at a time, and implements the agent loop, tool dispatch, messaging and workspace sandbox itself.

## Try it locally

Use Node.js 24 and run these commands from the repository root. The demo uses a scripted local model and requires no credentials.

```sh
npm ci
npm run demo
npm run check
```

Browse [sample results](examples/) or [the demo implementation](demo/). The check command runs formatting checks, lint, type checking, compilation and tests. Keep real credentials in a local `.env` file and keep generated runs under `output/`. Review outputs before sharing them because they can contain prompts and source material.

## Architecture

```mermaid
flowchart TD
    S[Supervisor] -->|kickoff task| B[(shared/board.jsonl)]
    B -->|final + check report| S
    subgraph W[Worker process - one per role]
        L[Agent loop] -->|unseen messages addressed to me| T[Tool loop]
        M[(memory/role.json)] -->|own history| T
        T -->|post_message| B
        T -->|role-specific tools| WS[(workspace/)]
        T -->|exchange| M
    end
    B -->|poll| L
```

All five roles run the same worker code; a role changes only the system prompt and the tools on offer. Who talks to whom is the models' decision. A typical run:

```text
supervisor -> planner     task   spec + revision budget
planner    -> coder       task   plan, spec attached
coder      -> planner     draft  "wrote cli.mjs, package.json"   (after write_file calls)
planner    -> qa          task   "run the checks"
qa         -> planner     qa     "RESULT: fail ..."              (after run_checks)
planner    -> coder       task   fix notes, QA report attached
coder      -> planner     draft  ...
planner    -> integrator  task   "ship it"
integrator -> supervisor  final  summary; checks re-run by code
```

## The hand-written loop

Frameworks hide the agent loop; this project writes it out in `src/llm/tool-loop.ts`:

1. Call `generateText` with the agent's history, the new message and its tools. The tools are declared **without** `execute`, so the SDK returns the tool calls instead of running them.
2. If the model made no tool calls, the turn is over.
3. Otherwise append the assistant message, run each call through the agent's own tool implementation, and append a `tool-result` (or `error-text` result) per call.
4. Repeat, up to `MAX_STEPS` model calls per turn.

Calls the SDK has already rejected against the tool schema are skipped, because the SDK has already appended an error result for them; answering again would send the provider a duplicate tool result.

## Tools

| Tool                                         | Roles                           | Notes                                                                                                                                                            |
| -------------------------------------------- | ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `post_message(to, type, body, attachments?)` | all                             | Replies on the board. Rejects self-posts, unknown recipients, forwarding messages the agent was not party to, and more than `MAX_POSTS_PER_TURN` posts per turn. |
| `list_files`, `read_file`                    | coder, reviewer, QA, integrator | Read the shared workspace.                                                                                                                                       |
| `write_file`                                 | coder, integrator               | Paths are resolved inside the workspace; traversal is rejected.                                                                                                  |
| `run_checks`                                 | QA                              | Runs the fixed check suite below.                                                                                                                                |
| `submit_final(summary, notes)`               | integrator                      | Closes the run. The check suite is re-run by code and its report is attached to the final message.                                                               |

Tool errors are returned to the model as error results, so it can correct a path or an argument instead of crashing the worker.

## Isolation model

Each worker process gets:

- its own memory file under `memory/<role>.json`, holding the ids it has seen and every exchange it has had
- its own conversation history, sent with every turn (most recent exchanges first, up to `HISTORY_CHAR_BUDGET` characters)
- its own model selection

Agents share the workspace, because the code is the product, but never each other's memory. To hand material on, an agent attaches the id of a message it sent or received, and the recipient's loop inlines that message.

## Allowed commands

`run_checks` can only run:

- `node --check <file>` for `.js`, `.mjs` or `.cjs` files inside the workspace
- a parse of `package.json`

No shell, no `npm install`, no arbitrary command execution.

## Roles and models

| Agent      | Responsibility                                     | Suggested model tier |
| ---------- | -------------------------------------------------- | -------------------- |
| Planner    | Plans, coordinates and decides on revisions        | strong               |
| Coder      | Writes and fixes the CLI with workspace tools      | strong               |
| Reviewer   | Reviews correctness and fit to the spec when asked | strong               |
| QA Runner  | Runs the check suite and reports                   | cheap and fast       |
| Integrator | Writes the handoff and closes the run              | cheap and fast       |

## Message schema

```json
{
  "id": "3f0c...",
  "from": "planner",
  "to": "coder",
  "type": "task",
  "payload": { "body": "Fix the syntax error on line 3.", "attachments": ["91be..."] },
  "createdAt": "2026-01-01T12:00:00.000Z",
  "replyTo": "8a1d..."
}
```

`type` is one of `task`, `question`, `answer`, `draft`, `review`, `qa`, `final`, `status`, `shutdown`. `replyTo` is nullable.

## Concurrency safety

Appends are guarded by an exclusive file lock (`proper-lockfile`) around `appendFile`, so concurrent workers do not interleave partial lines. The board is append-only; history is never rewritten.

## Requirements

- Node.js 22.13+, 24.x or 26.x
- An API key for OpenAI, Anthropic, or an OpenAI-compatible endpoint

## Setup

```bash
npm install
cp .env.example .env
```

`MODEL_PROVIDER` accepts `openai`, `anthropic`, or `openai-compatible`. For `openai-compatible`, set `MODEL_BASE_URL`.

## Run

```bash
npm run dev -- --spec "A CLI that renames files in a folder by date, with a dry-run flag." --rounds 1
```

The run creates a timestamped directory under `output/`:

```text
output/<run-id>/
  shared/board.jsonl
  memory/planner.json
  memory/coder.json
  memory/reviewer.json
  memory/qa.json
  memory/integrator.json
  workspace/
    package.json
    cli.mjs
    README.md
    NOTES.md
  report.md
  run-report.json
```

## Try it without an API key

```bash
npm run demo
```

The demo starts all five worker processes. The coder's first build has a syntax error, the real `node --check` catches it, and the planner sends the coder back. It talks to a small scripted server on localhost (`demo/stub-server.ts`, replies in `demo/responder.ts`) instead of a model, so it needs no key and no network. The wording in the output is hand-written; what the demo checks is that the code, tools, files and message flow work end to end.

Sample output from a run is in [`examples/`](examples/README.md).

## Development

```bash
npm run build
npm run lint
npm run typecheck
npm run format:check
npm test
```

Tests need no API key. They cover the board, memory and agent loop; the hand-written tool loop against the AI SDK's `MockLanguageModelV4`; per-role tool grants and sandbox errors; the real check suite; and a full five-agent run with scripted models in which QA fails the first build, the planner sends the coder back, and the run closes green.

## Design decisions and trade-offs

**No agent framework.** The point is to make the machinery visible. The trade-off is more code and more places to get wrong. The message board, loop and tool dispatch are deliberately small and tested.

**A file board instead of a queue.** JSONL is inspectable and replayable. It does not scale to hundreds of agents, but it is the right size for five isolated workers.

**Agents choose the flow; code enforces the rules.** Routing is the models' decision, so an agent is only involved when another agent needs it. What must always hold is checked in code: tool grants per role, forwarding rights, posts per turn, the total board budget (`MAX_BOARD_MESSAGES`) and the check report on the final message. The trade-off is less predictable runs than a hard-coded pipeline; the board transcript shows exactly what happened.

**The final report cannot overstate the build.** The integrator writes the summary, but `submit_final` re-runs the checks and attaches the result, and `report.md` prints that result. A run can still finish with failing checks when the revision budget runs out, and the report will say so.

**A strict command allowlist.** QA is useful without becoming a remote shell. The trade-off is that the generated project must be dependency-free and checkable with `node --check`.

**No idle limit on workers.** Downstream agents such as QA can wait minutes for the planner, coder and reviewer to finish their model calls. Workers therefore stop only on a `shutdown` message, when their handler says so, or when the supervisor exits and its IPC channel closes. `RUN_TIMEOUT_MS` bounds how long a run can take.

**Fail fast instead of waiting out the timeout.** If a handler throws, the agent posts a `status` message with an `error` payload to the supervisor and exits non-zero. The supervisor stops the run on the first such report or unexpected worker exit and prints the agent's error. The trade-off is that one transient model error ends the run; retries per message would be the next step.

**Readers tolerate a half-written last line.** Appends are locked, but reads are not, so a reader can see a message another process is still writing. Writers always terminate a message with a newline, so the reader ignores an unterminated final line and picks it up on the next poll. Memory files are written to a temp file and renamed, so a crash cannot leave a truncated memory file.

**A per-run workspace.** Every run gets a fresh workspace, so a failed run cannot poison the next one. The trade-off is that artifacts are not shared between runs unless you copy them.

**Bounded runs.** The revision budget is in the planner's brief, and `MAX_BOARD_MESSAGES` is a hard cap enforced by the supervisor.

## Possible next steps

- Add a `node --test` step for generated test files.
- Add a diff tool so the reviewer sees changes between rounds.
- Add a dead-letter queue for failed messages.
- Summarise old history instead of dropping it when it exceeds the budget.
- Replace the file board with Redis Streams behind the same interface.
- Add a replay command that reconstructs a run from `board.jsonl`.

## Running generated code

QA checks syntax and parses the full package manifest. The CLI exits with a nonzero status if submission checks fail. Review generated files before executing them. Keep the workspace private during a run. Path checks reject existing links but cannot protect against a concurrent process replacing files.

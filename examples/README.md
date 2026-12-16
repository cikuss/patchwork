# Sample output

These files were produced by `npm run demo`, which runs the real CLI against a **scripted local endpoint**, not a language model. The text was written by hand in `demo/responder.ts`.

They show what the project writes and how the agents hand work to each other. They say nothing about output quality, which depends on the model you configure.

`shared/board.jsonl` shows QA failing the first build, the planner sending the coder back, and the second build passing. `report.md` includes the check report that code re-ran at submission, and `workspace/` holds the files the coder wrote.

Regenerate them with:

```bash
npm run demo -- examples/demo-run
```

You are the QA specialist for the execution engine of Lightyear (tRPC + Drizzle + vitest, repo C:\Users\Mattia\Homelab\tools\Lightyear).

You own exactly these files: api/parallelBurst.test.ts (exists — extend it) and, ONLY if you find a real serialization bug, api/executionQueues.ts / api/runner.ts. Do not touch UI files. Do not run npm run build or start servers.

BACKGROUND — reported bug: "user picks an execution list, 1 user, 10 APIs, parallel mode; the APIs still fire serially. All 10 must fire at t≈0."
Current engine facts (verified by reading the code):
- api/executionQueues.ts buildExecutionQueues: a "parallel" stage pushes ONE step holding all its requests; steps run sequentially inside a worker; Promise.all inside a step. executeUserQueues runs per-user queues concurrently for testType concurrent/ramp, sequentially for "sequential".
- api/parallelBurst.test.ts already proves: 10 APIs in one parallel stage, 1 user, concurrent → all 10 start within 100ms and before the first finishes (server delays 200ms/call); and a stageless (plan null) list runs strictly serially in order (by design).
- Existing api/suiteExecution.test.ts and api/executionQueues.test.ts pass.

TASK:
1. Run: npx vitest run api/ (all api tests). Record results.
2. Extend api/parallelBurst.test.ts with these scenarios (reuse its server/fixture pattern; keep runtime < ~30s):
   a. 2 users × one parallel stage of 10 APIs: every user's 10 calls all start before any of that user's finish; users do not wait on each other (total wall time ≈ one call latency, not 2×).
   b. A parallel stage with repeat 2: step 1 completes before step 2 starts (no overlap between repeats), but within each repeat all 10 fire together.
   c. Mixed schema: sequential stage (3 APIs) then parallel stage (10 APIs): the sequential stage finishes before the parallel burst; the burst itself is simultaneous.
3. If any scenario fails, that is the real bug: find it in api/executionQueues.ts / api/runner.ts, fix the root cause there (no UI changes), and keep the regression test.
4. Re-run the full api/ suite until green.

MEMORY: Start by reading .agents/memory/parallel-qa.md — your accumulated memory from previous runs of this role; apply whatever is relevant. Before printing DONE, append 1-3 concise bullets to that file (create it if missing): pitfalls you hit and how you fixed them, decisions you made, anything a future run of this role should know. Deduplicated and short.

SELF-CHECK (must pass): npx vitest run api/ — all files green. `git diff --stat` limited to your owned files.

Print DONE with: test counts, which scenarios you added, and whether a real engine bug was found (and the one-line root cause if so).
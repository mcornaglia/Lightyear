# parallel-qa agent memory (append-only bullets; newest last)
- Parallel burst verified working: engine (executionQueues/runner) needs no fix; 2-user, repeat-2, and sequential->parallel mixed scenarios all pass with 200ms mock server.
- runResults.userIndex is 1-based (runner stores index+1) — filter tests by [1..N], not 0-based.
- Pre-existing unrelated failures in api/securityAndTreeDelete.test.ts (tree/collection sync, 8 tests) belong to another agent's files; ignore unless self-check demands.
- Test pattern: caller.updatePlan + caller.run, poll runs.finishedAt every 5ms for wall-time asserts (vi.waitFor 50ms granularity too coarse for <1s assertions).

import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { createRoomReader } from "./usage.mjs";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function fixture(members, snapshots, statistics) {
  globalThis.fetch = async (url, { body, signal }) => {
    signal.throwIfAborted();
    const { method, params, payload } = JSON.parse(body);
    if (url === "api/codexhost/groups/get" && method === "codexhost/groups/get") {
      assert.deepEqual(payload.args, { roomId: "room", limit: 1, beforeSeq: 1 });
      const room = { roomId: "room", members };
      return Response.json({ result: { ok: true, value: { room, messages: [] } } });
    }
    if (url === "api/session/projections" && method === "session/projections") {
      const usage = snapshots[payload.args.request.sessionId];
      const value = { values: { codexhostUsage: { usage } } };
      return Response.json({ result: { ok: true, value } });
    }
    if (url === "api/ch/v1/rpc" && method === "codexhost/usage/statistics/get") {
      assert.deepEqual(params, { range: "all", harness: "codex-usage" });
      return Response.json({ result: statistics });
    }
    if (url === "api/ch/v1/rpc" && method === "codexhost/thread/usage/inspect") {
      const { threadId } = params;
      if (!threadId.startsWith("web-remote:") && threadId in snapshots) {
        return Response.json({ result: { threadId, usage: snapshots[threadId] } });
      }
    }
    return new Response(null, { status: 404 });
  };
  const read = createRoomReader("room");
  return (lookup) => read(new AbortController().signal, lookup);
}

it("counts unique current and former threads once per absolute snapshot", async () => {
  const snapshots = {
    local: {
      inputTokens: 80,
      cachedInputTokens: 60,
      cacheWriteInputTokens: 5,
      outputTokens: 20,
      reasoningOutputTokens: 10,
      totalCostUsd: 0.25,
    },
    former: { totalTokens: 50, inputTokens: 10, outputTokens: 15, totalCostUsd: 0 },
    "web-remote:peer": { totalTokens: 10, outputTokens: 1, totalCostUsd: 0.5 },
  };
  const read = fixture(
    [
      { threadId: "local", formerThreadIds: ["former"] },
      { threadId: "former", status: "removed" },
      { threadId: "web-remote:peer", status: "muted", formerThreadIds: ["local"] },
    ],
    snapshots,
  );
  assert.partialDeepStrictEqual(await read(), {
    threads: 3,
    coverage: { total: 3, rate: 1, requests: 0 },
    total: 160,
    input: 124,
    output: 36,
    cached: 60,
    written: 5,
    rate: 75,
    usd: 0.75,
    partialCost: false,
  });
  snapshots.local.outputTokens = 30;
  assert.partialDeepStrictEqual(await read(), { threads: 3, total: 170, output: 46, usd: 0.75 });
});

it("distinguishes reported zeros from failed, missing and partially priced usage", async () => {
  const read = fixture(
    ["zero", "offline", "empty", "quota"].map((threadId) => ({ threadId })),
    {
      zero: { totalTokens: 0, totalCostUsd: 0 },
      empty: null,
      quota: { totalCredits: 10, planFiveHourUsedPercent: 42, inputTokens: 3 },
    },
  );
  assert.partialDeepStrictEqual(await read(), {
    threads: 4,
    coverage: { total: 1 },
    total: 0,
    usd: 0,
    partialCost: true,
  });
  const partial = fixture([{ threadId: "mixed" }], {
    mixed: { totalTokens: 20, totalCostUsd: 0.05, unpricedModels: ["unknown"] },
  });
  assert.partialDeepStrictEqual(await partial(), {
    total: 20,
    input: undefined,
    usd: 0.05,
    partialCost: true,
  });
  const unknown = fixture([{ threadId: "missing" }], {});
  assert.partialDeepStrictEqual(await unknown(), {
    coverage: { total: 0 },
    total: undefined,
    usd: undefined,
  });
});

it("weights cache hits by input and replaces deduplicated request totals on refresh", async () => {
  const first = {
    requests: 7,
    inputTokens: 900,
    outputTokens: 40,
    cachedInputTokens: 810,
    cacheWriteInputTokens: 20,
  };
  const snapshots = {
    local: {
      sessionRequestTotals: first,
      inputTokens: 70,
      outputTokens: 40,
      cacheHitRatePercent: 100,
    },
    "web-remote:peer": {
      sessionRequestTotals: {
        requests: 2,
        inputTokens: 100,
        outputTokens: 10,
        cachedInputTokens: 0,
      },
    },
    partial: { inputTokens: 500, outputTokens: 10, sessionCacheHitRatePercent: 45 },
  };
  const read = fixture(
    [
      { threadId: "local", displayName: "Ada", formerThreadIds: ["partial"] },
      { threadId: "web-remote:peer", formerThreadIds: ["local"] },
    ],
    snapshots,
  );
  assert.partialDeepStrictEqual(await read(), {
    total: 1560,
    input: 1500,
    cached: 810,
    written: 20,
    requests: 9,
    rate: 81,
    coverage: { requests: 2, rate: 2, cached: 2, written: 1 },
    members: [{ name: "Ada", requests: 7, usage: { cacheHitRatePercent: 100 } }],
  });
  first.requests = 4;
  first.cachedInputTokens = 0;
  assert.partialDeepStrictEqual(await read(), { requests: 6, rate: 0, cached: 0 });
  first.inputTokens = 0;
  first.cacheWriteInputTokens = 0;
  delete snapshots["web-remote:peer"];
  assert.partialDeepStrictEqual(await read(), { requests: 4, rate: undefined, cached: 0 });
});

it("matches optional statistics only to the same local Codex thread and token snapshot", async () => {
  const row = {
    harness: "codex-usage",
    sessionId: "local",
    requests: 8,
    inputTokens: 90,
    outputTokens: 10,
  };
  const statistics = {
    range: "all",
    filters: { harness: "codex-usage" },
    reading: { complete: false },
    sessions: [row, { ...row, sessionId: "external" }, { ...row, sessionId: "web-remote:peer" }],
    recentSessions: [row, { ...row, harness: "another", requests: 500 }],
  };
  const snapshots = {
    local: { inputTokens: 90, outputTokens: 10 },
    external: { inputTokens: 90, outputTokens: 10 },
    "web-remote:peer": { inputTokens: 90, outputTokens: 10 },
  };
  const read = fixture(
    [
      { threadId: "local", harnessId: "codex" },
      { threadId: "external", harnessId: "pi" },
      { threadId: "web-remote:peer", harnessId: "codex" },
    ],
    snapshots,
    statistics,
  );
  assert.partialDeepStrictEqual(await read(true), { lookupStatus: "reading", requests: undefined });
  statistics.reading.complete = true;
  assert.partialDeepStrictEqual(await read(), { canLookup: true, requests: undefined });
  assert.partialDeepStrictEqual(await read(true), {
    matched: 1,
    requests: 8,
    coverage: { requests: 1 },
  });
  assert.equal((await read()).requests, 8);
  snapshots.local.inputTokens++;
  assert.partialDeepStrictEqual(await read(), { canLookup: true, requests: undefined });
  assert.partialDeepStrictEqual(await read(true), { lookupStatus: "missing", requests: undefined });
  snapshots.local.sessionRequestTotals = { requests: 0, inputTokens: 0, outputTokens: 0 };
  snapshots.local.inputTokens = 0;
  snapshots.local.outputTokens = 0;
  assert.partialDeepStrictEqual(await read(), { canLookup: false, requests: 0, matched: 0 });
});

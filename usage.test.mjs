import assert from "node:assert/strict";
import { afterEach, it } from "node:test";
import { createRoomReader } from "./usage.mjs";

const originalFetch = globalThis.fetch;
afterEach(() => {
  globalThis.fetch = originalFetch;
});

function fixture(members, snapshots) {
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
    if (url === "api/ch/v1/rpc" && method === "codexhost/thread/usage/inspect") {
      const { threadId } = params;
      if (!threadId.startsWith("web-remote:") && threadId in snapshots) {
        return Response.json({ result: { threadId, usage: snapshots[threadId] } });
      }
    }
    return new Response(null, { status: 404 });
  };
  const read = createRoomReader("room");
  return () => read(new AbortController().signal);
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
  assert.deepEqual(await read(), {
    threads: 3,
    counted: 3,
    total: 160,
    input: 124,
    output: 36,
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
    counted: 1,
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
  assert.partialDeepStrictEqual(await unknown(), { counted: 0, total: undefined, usd: undefined });
});

let requestId = 0;

async function post(path, body, signal) {
  const response = await fetch(`api/${path}`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    cache: "no-store",
    priority: "low",
    body: JSON.stringify(body),
    signal: AbortSignal.any([signal, AbortSignal.timeout(12_000)]),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const reply = await response.json();
  if (reply.error) throw new Error("Host request failed");
  return reply.result;
}

async function webRequest(method, args, signal) {
  const result = await post(
    method,
    { type: "client-request", rpcId: `group-usage-${++requestId}`, method, payload: { args } },
    signal,
  );
  if (!result.ok) throw new Error("Web request failed");
  return result.value;
}

async function readThread(threadId, signal) {
  if (threadId.startsWith("web-remote:")) {
    const baseline = await webRequest(
      "session/projections",
      { request: { sessionId: threadId } },
      signal,
    );
    return baseline.values?.codexhostUsage?.usage;
  }
  const result = await post(
    "ch/v1/rpc",
    { method: "codexhost/thread/usage/inspect", params: { threadId } },
    signal,
  );
  return result.threadId === threadId ? result.usage : undefined;
}

function tokens(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function summarize(snapshots) {
  let total = 0;
  let input = 0;
  let output = 0;
  let usd = 0;
  let counted = 0;
  let priced = 0;
  let completeBreakdown = true;
  let unpriced = false;
  for (const usage of snapshots) {
    if (!usage) continue;
    const incoming = tokens(usage.inputTokens);
    const outgoing = tokens(usage.outputTokens);
    const amount =
      tokens(usage.totalTokens) ??
      (incoming !== undefined && outgoing !== undefined ? incoming + outgoing : undefined);
    if (amount !== undefined) {
      counted++;
      total += amount;
      if (outgoing !== undefined && outgoing <= amount) {
        output += outgoing;
        input += amount - outgoing;
      } else {
        completeBreakdown = false;
      }
    }
    if (Number.isFinite(usage.totalCostUsd) && usage.totalCostUsd >= 0) {
      priced++;
      usd += usage.totalCostUsd;
      if (usage.unpricedModels?.length) unpriced = true;
    }
  }
  return {
    threads: snapshots.length,
    counted,
    total: counted ? total : undefined,
    input: counted && completeBreakdown ? input : undefined,
    output: counted && completeBreakdown ? output : undefined,
    usd: priced ? usd : undefined,
    partialCost: priced > 0 && (unpriced || priced < snapshots.length),
  };
}

export function createRoomReader(roomId) {
  const history = new Map();
  return async (signal) => {
    const { room } = await webRequest(
      "codexhost/groups/get",
      { roomId, beforeSeq: 1, limit: 1 },
      signal,
    );
    if (room?.roomId !== roomId) throw new Error("Group unavailable");
    const current = new Set();
    const all = new Set();
    for (const member of room.members) {
      if (member.status !== "removed") current.add(member.threadId);
      all.add(member.threadId);
      for (const threadId of member.formerThreadIds ?? []) all.add(threadId);
    }
    for (const threadId of history.keys()) {
      if (current.has(threadId) || !all.has(threadId)) history.delete(threadId);
    }
    const pending = all.values();
    const snapshots = [];
    async function worker() {
      for (const threadId of pending) {
        signal.throwIfAborted();
        const usage =
          history.get(threadId) ?? (await readThread(threadId, signal).catch(() => undefined));
        signal.throwIfAborted();
        if (!current.has(threadId) && (usage?.totalTokens != null || usage?.inputTokens != null)) {
          history.set(threadId, usage);
        }
        snapshots.push(usage);
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, all.size) }, worker));
    return summarize(snapshots);
  };
}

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

function count(value) {
  return Number.isSafeInteger(value) && value >= 0 ? value : undefined;
}

function normalize(usage) {
  if (!usage) return {};
  const ledger = usage.sessionRequestTotals;
  const requests = count(ledger?.requests);
  const source = requests > 0 ? ledger : usage;
  const output = count(source.outputTokens);
  const incoming = count(source.inputTokens);
  const total = count(source.totalTokens) ?? count(incoming + output);
  const input = total !== undefined && output !== undefined ? count(total - output) : incoming;
  const sameTokens = input === usage.inputTokens && output === usage.outputTokens;
  const cached = count(
    source.cachedInputTokens ?? (sameTokens ? usage.cachedInputTokens : undefined),
  );
  const written = count(
    source.cacheWriteInputTokens ?? (sameTokens ? usage.cacheWriteInputTokens : undefined),
  );
  const consistent = input === undefined || (cached ?? 0) + (written ?? 0) <= input;
  return {
    total,
    input,
    output,
    cached: consistent ? cached : undefined,
    written: consistent ? written : undefined,
    requests,
    usage,
  };
}

async function readStatistics(candidates, signal) {
  const result = await post(
    "ch/v1/rpc",
    { method: "codexhost/usage/statistics/get", params: { range: "all", harness: "codex-usage" } },
    signal,
  );
  if (
    result.range !== "all" ||
    result.filters?.harness !== "codex-usage" ||
    result.failures?.some((item) => item.harness === "codex-usage")
  )
    throw new Error("Codex statistics unavailable");
  if (!result.reading?.complete) return undefined;
  const matches = new Map();
  for (const row of [...result.sessions, ...(result.recentSessions ?? [])]) {
    if (row.harness !== "codex-usage" || !candidates.has(row.sessionId)) continue;
    if (count(row.requests) === undefined || row.unmeteredRequests > 0) continue;
    matches.set(row.sessionId, {
      input: row.inputTokens,
      output: row.outputTokens,
      requests: row.requests,
    });
  }
  return matches;
}

function summarize(snapshots) {
  const sums = { total: 0, input: 0, output: 0, cached: 0, written: 0, requests: 0 };
  const coverage = { total: 0, cached: 0, written: 0, requests: 0, rate: 0 };
  let cacheInput = 0;
  let cacheReads = 0;
  let usd = 0;
  let priced = 0;
  let completeBreakdown = true;
  let unpriced = false;
  for (const snapshot of snapshots) {
    const { total, input, output, cached, usage } = snapshot;
    for (const field of ["total", "cached", "written", "requests"]) {
      if (snapshot[field] === undefined) continue;
      sums[field] += snapshot[field];
      coverage[field]++;
    }
    if (total !== undefined) {
      if (input !== undefined && output !== undefined) {
        sums.input += input;
        sums.output += output;
      } else {
        completeBreakdown = false;
      }
    }
    if (cached !== undefined && input !== undefined) {
      coverage.rate++;
      cacheInput += input;
      cacheReads += cached;
    }
    if (Number.isFinite(usage?.totalCostUsd) && usage.totalCostUsd >= 0) {
      priced++;
      usd += usage.totalCostUsd;
      if (usage.unpricedModels?.length) unpriced = true;
    }
  }
  return {
    threads: snapshots.length,
    coverage,
    total: coverage.total ? sums.total : undefined,
    input: coverage.total && completeBreakdown ? sums.input : undefined,
    output: coverage.total && completeBreakdown ? sums.output : undefined,
    cached: coverage.cached ? sums.cached : undefined,
    written: coverage.written ? sums.written : undefined,
    requests: coverage.requests ? sums.requests : undefined,
    rate: cacheInput > 0 ? (cacheReads / cacheInput) * 100 : undefined,
    usd: priced ? usd : undefined,
    partialCost: priced > 0 && (unpriced || priced < snapshots.length),
  };
}

export function createRoomReader(roomId) {
  const history = new Map();
  let statistics = new Map();
  return async (signal, lookup = false) => {
    const { room } = await webRequest(
      "codexhost/groups/get",
      { roomId, beforeSeq: 1, limit: 1 },
      signal,
    );
    if (room?.roomId !== roomId) throw new Error("Group unavailable");
    const current = new Map();
    const localCodex = new Set();
    const all = new Set();
    for (const member of room.members) {
      if (member.status !== "removed") current.set(member.threadId, member.displayName);
      if (member.harnessId === "codex" && !member.threadId.startsWith("web-remote:"))
        localCodex.add(member.threadId);
      all.add(member.threadId);
      for (const threadId of member.formerThreadIds ?? []) all.add(threadId);
    }
    for (const threadId of history.keys()) {
      if (current.has(threadId) || !all.has(threadId)) history.delete(threadId);
    }
    const pending = all.values();
    const snapshots = new Map();
    async function worker() {
      for (const threadId of pending) {
        signal.throwIfAborted();
        const usage =
          history.get(threadId) ?? (await readThread(threadId, signal).catch(() => undefined));
        signal.throwIfAborted();
        const snapshot = normalize(usage);
        if (!current.has(threadId) && snapshot.total !== undefined) history.set(threadId, usage);
        snapshots.set(threadId, snapshot);
      }
    }
    await Promise.all(Array.from({ length: Math.min(4, all.size) }, worker));
    const candidates = new Set();
    for (const threadId of localCodex) {
      const { requests, input, output } = snapshots.get(threadId);
      if (requests === undefined && input !== undefined && output !== undefined)
        candidates.add(threadId);
    }
    let lookupStatus;
    if (lookup && candidates.size) {
      try {
        const matches = await readStatistics(candidates, signal);
        if (matches) statistics = matches;
        else lookupStatus = "reading";
      } catch {
        signal.throwIfAborted();
        lookupStatus = "unavailable";
      }
    }
    let matched = 0;
    for (const [threadId, previous] of statistics) {
      const snapshot = snapshots.get(threadId);
      if (
        candidates.has(threadId) &&
        previous.input === snapshot.input &&
        previous.output === snapshot.output
      ) {
        snapshot.requests = previous.requests;
        matched++;
      } else statistics.delete(threadId);
    }
    if (lookup && !lookupStatus && matched < candidates.size) lookupStatus = "missing";
    const members = [];
    for (const [threadId, name] of current) {
      const { usage, requests } = snapshots.get(threadId);
      if (name && usage) members.push({ name, usage, requests });
    }
    return {
      ...summarize([...snapshots.values()]),
      members,
      lookupStatus,
      canLookup: matched < candidates.size,
      matched,
    };
  };
}

import { createRoomReader } from "./usage.mjs";

const pageSelector = "[data-group-chat-page]";
const actionSelector = "[data-group-composer-action]";
const seatSelector = "[data-workbench-seat-filter]";
const structure = `${pageSelector}, ${actionSelector}, ${seatSelector}`;
const activity = "[data-group-member-pill], [data-group-live-member], [data-group-msg-seq]";

const compact = new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 });
const exact = new Intl.NumberFormat("en-US");
const percent = (value) => `${Number(value.toFixed(1))}%`;

function element(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function createView(container, signal, lookup) {
  const chinese = document.documentElement.lang.toLowerCase().startsWith("zh");
  const label = (zh, en) => (chinese ? zh : en);
  const trigger = element("button");
  trigger.type = "button";
  const panel = element("section");
  const content = element("div");
  const supplement = element("button");
  supplement.type = "button";
  supplement.addEventListener("click", () => {
    if (supplement.getAttribute("aria-disabled") !== "true") lookup();
  });
  panel.id = "group-chat-usage-details";
  panel.hidden = true;
  panel.tabIndex = 0;
  panel.setAttribute("aria-label", label("群聊用量", "Group usage"));
  if (panel.showPopover) panel.popover = "manual";
  panel.append(content, supplement);
  trigger.setAttribute("aria-controls", panel.id);
  trigger.setAttribute("aria-expanded", "false");
  container.append(trigger, panel);
  let pinned = false;
  let hiding;

  function position() {
    if (panel.hidden) return;
    const rect = trigger.getBoundingClientRect();
    const above = rect.top > window.innerHeight - rect.bottom;
    const available = above ? rect.top : window.innerHeight - rect.bottom;
    panel.style.maxHeight = `${Math.max(0, Math.min(520, available - 16))}px`;
    panel.style.bottom = above ? `${window.innerHeight - rect.top + 4}px` : "auto";
    panel.style.top = above ? "auto" : `${rect.bottom + 4}px`;
    const left = (rect.left + rect.right - panel.offsetWidth) / 2;
    panel.style.left = `${Math.max(12, Math.min(left, window.innerWidth - panel.offsetWidth - 12))}px`;
  }

  function show() {
    clearTimeout(hiding);
    if (!panel.hidden || trigger.disabled) return;
    panel.hidden = false;
    panel.showPopover?.();
    trigger.setAttribute("aria-expanded", "true");
    position();
  }

  function hide() {
    clearTimeout(hiding);
    pinned = false;
    if (panel.hidden) return;
    panel.hidePopover?.();
    panel.hidden = true;
    trigger.setAttribute("aria-expanded", "false");
  }

  container.addEventListener("pointerenter", (event) => {
    if (event.pointerType === "mouse") show();
  });
  container.addEventListener("pointerleave", () => {
    if (!pinned && !container.contains(document.activeElement)) hiding = setTimeout(hide, 150);
  });
  trigger.addEventListener("focus", show);
  trigger.addEventListener("click", () => {
    if (pinned) return hide();
    pinned = true;
    show();
  });
  container.addEventListener("focusout", (event) => {
    if (!container.contains(event.relatedTarget)) hide();
  });
  document.addEventListener(
    "pointerdown",
    (event) => {
      if (!panel.hidden && !container.contains(event.target)) hide();
    },
    { signal, capture: true },
  );
  document.addEventListener(
    "keydown",
    (event) => {
      if (event.key !== "Escape" || event.isComposing || panel.hidden) return;
      if (panel.contains(document.activeElement)) trigger.focus({ preventScroll: true });
      hide();
      event.stopPropagation();
    },
    { signal, capture: true },
  );
  window.addEventListener("resize", position, { signal });
  window.addEventListener("scroll", position, { signal, capture: true });
  signal.addEventListener("abort", hide, { once: true });

  function render(data, busy = false) {
    trigger.disabled = !data?.threads;
    if (trigger.disabled) {
      hide();
      trigger.textContent =
        data === undefined
          ? label("正在统计群聊用量…", "Loading group usage…")
          : data === null
            ? label("暂时无法读取群聊用量", "Group usage unavailable")
            : label("暂无成员会话", "No member threads");
      return;
    }
    const { threads, coverage, total, input, output, cached, written, requests, rate, usd } = data;
    const partial = label("（部分）", " (partial)");
    const price =
      usd === undefined
        ? undefined
        : (usd > 0 && usd < 0.001 ? "<$0.001" : `$${usd.toFixed(usd < 1 ? 3 : 2)}`) +
          (data.partialCost ? partial : "");
    const fraction = (field) =>
      coverage[field] < threads ? ` (${coverage[field]}/${threads})` : "";
    const parts = [];
    if (total !== undefined) {
      const heading =
        coverage.total < threads ? label("小计", "Subtotal") : label("群聊累计", "Group total");
      parts.push(
        element(
          "strong",
          `${heading} ${compact.format(total)} ${label("Token", "tokens")}${fraction("total")}`,
        ),
      );
    } else parts.push(element("strong", label("群聊用量", "Group usage")));
    parts.push(
      element(
        "span",
        `${label("请求", "Requests")} ${requests === undefined ? "—" : exact.format(requests) + fraction("requests")}`,
      ),
    );
    if (cached !== undefined)
      parts.push(
        element(
          "span",
          `${label("缓存读取", "Cache read")} ${compact.format(cached)}${fraction("cached")}`,
        ),
      );
    if (rate !== undefined)
      parts.push(
        element("span", `${label("缓存命中率", "Cache hit")} ${percent(rate)}${fraction("rate")}`),
      );
    if (price) parts.push(element("span", `${label("预估", "Est.")} ${price}`));
    trigger.replaceChildren(...parts);

    const details = document.createDocumentFragment();
    function group(title, rows) {
      const list = element("dl");
      for (const [name, value, full] of rows) {
        if (value === undefined) continue;
        const amount = element("dd", value);
        if (full) amount.title = full;
        list.append(element("dt", name), amount);
      }
      if (list.childElementCount) details.append(element("h3", title), list);
    }
    const tokens = (name, value, field) => [
      name + fraction(field),
      value === undefined ? "—" : compact.format(value),
      value === undefined ? "" : exact.format(value),
    ];
    details.append(element("header", label("群聊用量", "Group usage")));
    group(label("会话", "Threads"), [
      [label("已统计 Token 的会话", "Threads with tokens"), `${coverage.total} / ${threads}`],
      [
        label("请求数", "Requests") + fraction("requests"),
        requests === undefined ? "—" : exact.format(requests),
      ],
      [label("预估费用", "Estimated cost"), price],
    ]);
    group(label("缓存", "Cache"), [
      [
        label("平均缓存命中率", "Average cache hit rate") + fraction("rate"),
        rate === undefined ? "—" : percent(rate),
      ],
      tokens(label("缓存读取", "Cache read"), cached, "cached"),
      written > 0 ? tokens(label("缓存写入", "Cache write"), written, "written") : [],
    ]);
    group(label("Token", "Tokens"), [
      [
        label("输入 / 输出", "Input / output"),
        input === undefined ? undefined : `${compact.format(input)} / ${compact.format(output)}`,
        input === undefined ? "" : `${exact.format(input)} / ${exact.format(output)}`,
      ],
      tokens(
        coverage.total < threads ? label("小计", "Subtotal") : label("总数", "Total"),
        total,
        "total",
      ),
    ]);
    for (const member of data.members) {
      const usage = member.usage;
      const speed = (value) =>
        value === undefined ? undefined : `${Number(value.toFixed(value >= 100 ? 0 : 1))} tok/s`;
      const latency = usage.latestRequestTimeToFirstOutputMs ?? usage.timeToFirstOutputMs;
      const recent = usage.cacheHitRatePercent;
      const average = usage.sessionCacheHitRatePercent;
      const context =
        usage.contextUsagePercent ??
        (usage.contextWindowTokens > 0 && usage.contextUsedTokens !== undefined
          ? (usage.contextUsedTokens / usage.contextWindowTokens) * 100
          : undefined);
      group(member.name, [
        [
          label("上下文占用", "Context"),
          context === undefined
            ? undefined
            : percent(context) +
              (usage.contextWindowTokens ? ` / ${compact.format(usage.contextWindowTokens)}` : ""),
        ],
        [
          label("请求数", "Requests"),
          member.requests === undefined ? undefined : exact.format(member.requests),
        ],
        [
          label("最近缓存命中（CH）", "Last cache hit (CH)"),
          recent === undefined ? undefined : percent(recent),
        ],
        [
          label("平均缓存命中率", "Average cache hit rate"),
          average === undefined ? undefined : percent(average),
        ],
        [label("输出速度（TPS）", "Output speed (TPS)"), speed(usage.outputTokensPerSecond)],
        [label("平均输出速度", "Average speed"), speed(usage.sessionOutputTokensPerSecond)],
        [
          label("首 token（TTFT）", "First token (TTFT)"),
          latency === undefined
            ? undefined
            : latency < 1000
              ? `${latency} ms`
              : `${Number((latency / 1000).toFixed(1))} ${label("秒", "s")}`,
        ],
      ]);
    }
    details.append(
      element(
        "p",
        label(
          "括号内为已统计会话数 / 全部会话数。含保留的历史会话，复用会话可能包含群外用量。",
          "Fractions show reporting threads / all threads. Includes retained history and any prior usage in reused threads.",
        ),
      ),
    );
    if (coverage.requests < threads)
      details.append(
        element(
          "p",
          label(
            "部分会话未提供完整请求记录。",
            "Complete request records are unavailable for some threads.",
          ),
        ),
      );
    if (data.matched)
      details.append(
        element(
          "p",
          label(
            `已从本机用量统计补充 ${data.matched} 个会话的请求数。`,
            `Local usage statistics supplied requests for ${data.matched} threads.`,
          ),
        ),
      );
    if (data.lookupStatus === "reading")
      details.append(
        element(
          "p",
          label(
            "本机统计尚在读取，请稍后重试。",
            "Local statistics are loading. Try again shortly.",
          ),
        ),
      );
    if (data.lookupStatus === "missing")
      details.append(
        element(
          "p",
          label(
            "部分会话未列出或 Token 尚未同步。",
            "Some threads are unlisted or their token counts differ.",
          ),
        ),
      );
    if (data.lookupStatus === "unavailable")
      details.append(
        element(
          "p",
          label("暂时无法读取本机用量统计。", "Local usage statistics are unavailable."),
        ),
      );
    content.replaceChildren(details);
    if (!data.canLookup && document.activeElement === supplement)
      panel.focus({ preventScroll: true });
    supplement.hidden = !data.canLookup;
    supplement.setAttribute("aria-disabled", String(busy));
    supplement.textContent = busy
      ? label("正在读取本机统计…", "Reading local statistics…")
      : label("从本机用量统计补充 Codex 请求数", "Get Codex requests from local statistics");
    position();
  }
  return render;
}

function attach(api, parent, page, roomId) {
  const mount = api.dom.mount(parent);
  if (!mount) return;
  const { container } = mount;
  const controller = new AbortController();
  const read = createRoomReader(roomId);
  let timer;
  let due = Infinity;
  let reading = false;
  let pending = false;
  let retry = true;
  let lookup = false;
  let retryLookup = false;
  let latest;
  const render = createView(container, controller.signal, () => {
    lookup = true;
    retryLookup = true;
    render(latest, true);
    if (!reading) schedule(0);
  });
  render(undefined);

  function schedule(delay) {
    const next = Date.now() + delay;
    if (next >= due) return;
    due = next;
    clearTimeout(timer);
    timer = setTimeout(refresh, delay);
  }

  async function refresh() {
    due = Infinity;
    reading = true;
    const requested = lookup;
    lookup = false;
    const usage = await read(controller.signal, requested).catch(() => null);
    if (controller.signal.aborted) return;
    reading = false;
    latest = usage;
    if (requested && retryLookup && usage?.lookupStatus === "reading") {
      retryLookup = false;
      lookup = true;
    }
    render(usage, lookup);
    const running = page.querySelector(
      '[data-group-composer-action="stop"], [data-group-live-member]',
    );
    if (lookup) {
      schedule(retryLookup ? 0 : 2_000);
    } else if (pending) {
      pending = false;
      schedule(1_500);
    } else if (running) {
      schedule(15_000);
    } else if (retry && (!usage || usage.coverage.total < usage.threads)) {
      retry = false;
      schedule(4_000);
    }
  }

  void refresh();
  return {
    container,
    roomId,
    changed() {
      retry = true;
      if (reading) pending = true;
      else schedule(1_500);
    },
    dispose() {
      controller.abort();
      clearTimeout(timer);
      mount.dispose();
    },
  };
}

function containsMatch(nodes, selector) {
  for (const node of nodes) {
    if (node.nodeType === 1 && (node.matches(selector) || node.querySelector(selector)))
      return true;
  }
  return false;
}

export function activate(api) {
  let active;
  function sync() {
    const page = document.hidden ? null : document.querySelector(pageSelector);
    const roomId = page?.getAttribute("data-group-chat-page");
    const parent =
      roomId && !page.querySelector(seatSelector)
        ? page.querySelector(actionSelector)?.closest("div:has(> textarea)")?.parentElement
        : null;
    if (parent && active?.roomId === roomId && active.container.parentElement === parent) return;
    active?.dispose();
    active = parent ? attach(api, parent, page, roomId) : undefined;
  }

  const observer = new MutationObserver((records) => {
    if (document.hidden) return;
    let refresh = false;
    let resync = active && !active.container.isConnected;
    for (const record of records) {
      if (record.attributeName === "lang" && record.target === document.documentElement) {
        active?.dispose();
        active = undefined;
        resync = true;
      } else if (active && record.attributeName === "data-group-composer-action") {
        refresh = true;
      } else if (
        record.type === "attributes" ||
        containsMatch(record.addedNodes, structure) ||
        containsMatch(record.removedNodes, seatSelector)
      ) {
        resync = true;
      } else if (
        active &&
        (containsMatch(record.addedNodes, activity) || containsMatch(record.removedNodes, activity))
      ) {
        refresh = true;
      }
    }
    const previous = active;
    if (resync) sync();
    if (refresh && previous === active) active?.changed();
  });
  observer.observe(document.documentElement, {
    childList: true,
    subtree: true,
    attributeFilter: [
      "data-group-chat-page",
      "data-group-composer-action",
      "data-workbench-seat-filter",
      "lang",
    ],
  });
  document.addEventListener("visibilitychange", sync);
  sync();
  function dispose() {
    observer.disconnect();
    document.removeEventListener("visibilitychange", sync);
    api.signal.removeEventListener("abort", dispose);
    active?.dispose();
    active = undefined;
  }
  api.signal.addEventListener("abort", dispose, { once: true });
  return dispose;
}

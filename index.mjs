import { createRoomReader } from "./usage.mjs";

const pageSelector = "[data-group-chat-page]";
const actionSelector = "[data-group-composer-action]";
const seatSelector = "[data-workbench-seat-filter]";
const structure = `${pageSelector}, ${actionSelector}, ${seatSelector}`;
const activity = "[data-group-member-pill], [data-group-live-member], [data-group-msg-seq]";

function render(container, usage, chinese) {
  const label = (zh, en) => (chinese ? zh : en);
  const format = new Intl.NumberFormat(chinese ? "zh-CN" : "en-US");
  const parts = [];
  function add(text, tag = "span") {
    const part = document.createElement(tag);
    part.textContent = text;
    parts.push(part);
  }
  if (usage === undefined) {
    add(label("正在统计群聊用量…", "Loading group usage…"));
  } else if (usage === null) {
    add(label("暂时无法读取群聊用量", "Group usage unavailable"));
  } else if (!usage.threads) {
    add(label("暂无成员会话", "No member threads"));
  } else {
    const { threads, counted, total, input, output, usd, partialCost } = usage;
    if (total === undefined) {
      add(label("暂无群聊 Token 数据", "Group tokens unavailable"));
    } else {
      const partial = counted < threads;
      const heading = partial
        ? label("成员会话小计", "Thread subtotal")
        : label("成员会话累计", "Member thread total");
      add(`${heading} ${format.format(total)} ${label("Token", "tokens")}`, "strong");
      if (partial) {
        add(`${counted}/${threads} ${label("个会话", "threads")}`);
      } else if (input !== undefined) {
        add(`${label("输入", "In")} ${format.format(input)}`);
        add(`${label("输出", "Out")} ${format.format(output)}`);
      }
    }
    if (usd !== undefined) {
      const price = usd > 0 && usd < 0.001 ? "<$0.001" : `$${usd.toFixed(usd < 1 ? 3 : 2)}`;
      const suffix = partialCost ? label("（部分）", " (partial)") : "";
      add(`${label("预估", "Est.")} ${price}${suffix}`);
    }
  }
  const detail = label(
    "按成员会话去重，包含群聊保留的历史会话。复用会话时可能包含群外用量。",
    "Unique member threads, including retained history. Reused threads may include usage outside this group.",
  );
  const title = `${parts.map((part) => part.textContent).join(" · ")}\n${detail}`;
  if (container.title === title) return;
  container.title = title;
  container.replaceChildren(...parts);
}

function attach(api, parent, page, roomId) {
  const mount = api.dom.mount(parent);
  if (!mount) return;
  const { container } = mount;
  const controller = new AbortController();
  const read = createRoomReader(roomId);
  const chinese = document.documentElement.lang.toLowerCase().startsWith("zh");
  let timer;
  let due = Infinity;
  let reading = false;
  let pending = false;
  let retry = true;
  container.setAttribute("role", "status");
  render(container, undefined, chinese);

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
    const usage = await read(controller.signal).catch(() => null);
    if (controller.signal.aborted) return;
    reading = false;
    render(container, usage, chinese);
    const running = page.querySelector(
      '[data-group-composer-action="stop"], [data-group-live-member]',
    );
    if (pending) {
      pending = false;
      schedule(1_500);
    } else if (running) {
      schedule(15_000);
    } else if (retry && (!usage || usage.counted < usage.threads)) {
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

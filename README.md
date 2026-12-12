# 群聊用量

在 CodexHost 独立桌面端、Web 和 PWA 的「插件」中导入 [group-chat-usage.zip](https://github.com/lonehsigle/codexhost-group-chat-usage/releases/latest/download/group-chat-usage.zip) 并启用，也可以直接导入 [GitHub 仓库](https://github.com/lonehsigle/codexhost-group-chat-usage)。打开群聊主会话，用量行会出现在输入框下方。普通单聊和工作台的单成员视图不显示。扩展使用 `web` 入口，不支持注入官方 Codex Desktop 的界面。

**群聊累计 12.4K Token**　请求 18　缓存读取 9K　缓存命中率 75%　预估 $0.120

悬停或用键盘聚焦用量行预览，点击固定浮窗，按 `Esc` 或点击外部关闭。浮窗展示会话覆盖数、请求数、缓存读写、输入与输出、累计 Token 和费用。悬停在简写的 Token 数量上可查看精确值。下方按当前成员列出可用的上下文占用、请求数、最近缓存命中（CH）、平均缓存命中率、输出速度、平均输出速度和首 token 延迟（TTFT）。

## 统计口径

- 按群聊成员的会话 ID 去重，包含静音成员、群聊仍保留的已移除成员及重置或重新绑定前的历史会话。旧版 Host 未保留的历史会话无法计入。
- 用量取成员会话的累计快照，复用会话可能包含入群前或群聊外的消耗。每次刷新替换快照。优先取完整逐请求记录的汇总，缺失时沿用会话原生 Token 快照。输入包含缓存读写，输出包含推理，均只计一次。
- 请求数取 Host 根据完整历史按请求 ID 去重的 `usage.sessionRequestTotals.requests`。历史不完整、未接入逐请求计量或仅恢复了性能计时的会话可能没有请求数。消息数和对话轮数不参与计算。
- 群聊缓存命中率 = 缓存读取合计 ÷ 同批会话的输入合计。仅纳入同时提供这两项的会话。明确的零命中显示 `0%`，分母为零或缺失时显示 `—`。最近命中率和性能只按成员展示。
- `(2/3)` 表示该指标在 3 个会话中有 2 个可用。没有数据时显示 `—` 或隐藏。美元费用按已计价部分汇总，缺少部分价格时标注「部分」。不同账号的额度、余额和 Credits 不参与合计。
- 在进入群聊、页面恢复可见、成员或消息变化时刷新。成员运行期间约每 15 秒更新一次。离开主会话或停用插件时取消请求并清除挂载。历史会话的快照只在当前页面使用。

扩展仅通过同源接口读取数据。`codexhost/groups/get` 以 `beforeSeq: 1` 读取成员信息。本地会话使用 `codexhost/thread/usage/inspect`，远程会话使用 `session/projections` 中的用量。远程数据可能有延迟。扩展没有后台进程，不写入会话或持久化统计数据。

## 在旧版 Host 查看请求数

自动显示请求数需要 Host 提供 `sessionRequestTotals`。本机官方 Codex 会话缺少此字段时，可在浮窗点击「从本机用量统计补充 Codex 请求数」。该操作会请求当前 Host 的 `codexhost/usage/statistics/get`，按 `codex-usage` 筛选全部时间，可能触发 Host 更新本机统计索引。插件只保留本群会话的匹配结果。首次读取尚未结束时会自动重试一次。

Host 只返回「最近会话」和「最耗会话」中的有限条目。会话 ID、累计输入和输出必须同时匹配。Token 改变后旧结果失效，可再次点击补充。未列出的会话、远程会话及无法可靠对应原生 ID 的其他 Harness 仍可能缺少请求数。

## 开发与打包

仓库根目录可直接作为本机插件目录导入。无需安装依赖；使用 Node.js 24 运行测试，用 `zip` 打包发布文件。

```sh
node --test
mkdir -p dist
zip -X dist/group-chat-usage.zip manifest.json index.mjs usage.mjs style.css LICENSE GPL-3.0.txt
```

## 许可证

本插件采用 [GNU Lesser General Public License v3.0](LICENSE)（`LGPL-3.0-only`）。该许可证引用的 [GNU GPL v3.0 条款](GPL-3.0.txt)随插件一同分发。

# 群聊用量

在 CodexHost 独立桌面端、Web 和 PWA 的「插件」中导入 [group-chat-usage.zip](https://github.com/lonehsigle/codexhost-group-chat-usage/releases/latest/download/group-chat-usage.zip) 并启用，也可以直接导入 [GitHub 仓库](https://github.com/lonehsigle/codexhost-group-chat-usage)。打开群聊主会话，用量行会出现在输入框下方。普通单聊和工作台的单成员视图不显示。扩展使用 `web` 入口，不支持注入官方 Codex Desktop 的界面。

显示示例：**成员会话累计 12,357 Token**　输入 12,345　输出 12　预估 $0.120

## 统计口径

- 按群聊成员的会话 ID 去重，包含静音成员、群聊仍保留的已移除成员及重置或重新绑定前的历史会话。旧版 Host 未保留的历史会话无法计入。
- 用量是成员会话的累计快照。复用已有会话时，可能包括入群前或群聊外的消耗。每次刷新替换快照，缓存读写与推理 Token 不重复相加。
- Token 数据不完整时显示小计和已统计的会话数。费用按可用的美元金额独立汇总，缺少部分价格时标注「部分」，没有价格时隐藏。不同账号的额度、余额和 Credits 不参与合计。
- 在进入群聊、页面恢复可见、成员或消息变化时刷新。成员运行期间约每 15 秒更新一次。离开主会话或停用插件时取消请求并清除挂载。历史会话的快照只在当前页面使用。

扩展仅通过同源接口读取数据。`codexhost/groups/get` 以 `beforeSeq: 1` 读取成员信息。本地会话使用 `codexhost/thread/usage/inspect`，远程会话使用 `session/projections` 中的用量。远程数据可能有延迟。扩展没有后台进程，不写入会话或持久化统计数据。

## 开发与打包

仓库根目录可直接作为本机插件目录导入。无需安装依赖；使用 Node.js 24 运行测试，用 `zip` 打包发布文件。

```sh
node --test
mkdir -p dist
zip -X dist/group-chat-usage.zip manifest.json index.mjs usage.mjs style.css
```

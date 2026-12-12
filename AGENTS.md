# 群聊用量扩展

- `manifest.json`、`index.mjs`、`usage.mjs` 和 `style.css` 是直接加载的 Web 扩展文件，不需要构建或安装依赖。
- 保持同源、只读；不要重复累计绝对快照，也不要把缺失的指标当成零。
- 使用 Node.js 24 运行 `node --test`；按 `README.md` 打包。发布新包时同步递增清单版本。

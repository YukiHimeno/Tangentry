# WorkBuddy 本机 MCP 接入

WorkBuddy 可以通过本地 stdio 进程连接 Tangentry 的 MCP 桥接程序。新构建的 Tangentry 桌面包包含 `tangentry-mcp`；服务器构建和 Docker 镜像不包含它。下述步骤适用于 WorkBuddy 与 Tangentry 在同一台 macOS 或 Linux 机器、同一用户下运行的情况；尚未在实际 WorkBuddy 客户端中验证。

**Windows 暂不可用**：Windows 的文件权限模型不同，目前尚未实现和验证安全的 ACL 创建及检查。即使桌面包包含桥接程序，Gateway 也会在生成令牌前拒绝启动；应用启动时也不会在 Windows 上自动恢复 Gateway。请勿绕过此限制。

Windows 支持还需要在创建连接目录和文件时设置并验证受保护的 ACL，并处理已有目录、父目录可替换、重解析点和文件替换等情况。连接目录同时存放 Gateway 设置，设置文件的完整性也需要保护。这些行为需要在真实 Windows 环境及不同用户账户下验证。ACL 不能隔离同账户进程，也不能作为抵御拥有系统特权的进程的边界。

## 非桌面部署：构建桥接程序

桌面用户可跳过本节。对于服务器构建或旧桌面包，安装项目所需的 Go 版本，然后在仓库根目录执行：

```sh
mkdir -p build
(cd src && go build -o ../build/tangentry-mcp ./cmd/tangentry-mcp)
```

将 `build/tangentry-mcp` 的**绝对路径**记下来。它必须是运行 WorkBuddy 的机器上实际可执行的文件；不要依赖图形应用继承终端的 `PATH`。升级 Tangentry 后应使用匹配版本的源码重新构建。以上命令不构建或启动 Tangentry 桌面应用。

## 连接

1. 启动本机 Tangentry，在「设置 → Agent 与 MCP」启用 Agent Gateway，按需选择最小授权范围。保持 Tangentry 运行。
2. 在同一页面复制 MCP 配置。新桌面包会提供桥接程序和连接文件的绝对路径。其他部署需要自行填写构建出的程序路径及页面显示的连接文件路径，例如：

   ```json
   {
     "mcpServers": {
       "tangentry": {
         "command": "/absolute/path/to/Tangentry/build/tangentry-mcp",
         "args": ["--connection-file", "/absolute/path/to/agent/connection.json"]
       }
     }
   }
   ```

   示例路径必须替换成自己的路径；JSON 中的引号和反斜杠需要按 JSON 规则转义。连接文件路径以 Tangentry 设置页显示的值为准。
3. 在 WorkBuddy 侧边栏进入「插件 → MCP 服务器 → 配置 MCP」，按界面提示添加配置并保存。已有其他 `mcpServers` 时只合并 `tangentry` 条目，不要覆盖它们。官方文档也列出用户级 `~/.workbuddy/mcp.json` 和项目级 `<项目目录>/.workbuddy/mcp.json`。界面或配置格式以所用 WorkBuddy 版本为准。
4. 按 WorkBuddy 提示信任并启用服务，检查连接状态；必要时重新打开会话。尝试让 WorkBuddy 列出 Tangentry 工具并调用已授权的读取工具。具体工具取决于所选权限。

## 安全与排查

- Gateway 只监听本机 `127.0.0.1`，它的 HTTP 接口不是 MCP HTTP 服务。WorkBuddy 应启动 stdio 桥接程序，不要把 Gateway 地址当作远程 MCP URL，也不要将端口暴露到网络。
- 连接文件包含 bearer token，视为密码：不要上传、分享、粘贴文件内容或提交到仓库。macOS/Linux 下需保持文件权限 `0600`，目录限制为当前用户访问。配置中只填写文件路径。
- 令牌有效期为 24 小时；重启 Gateway、变更授权或轮换令牌后，已有桥接进程持有的连接可能失效。过期时在设置页轮换令牌，再重启 WorkBuddy 的 MCP 服务以读取新连接文件。
- 如果服务未连接，确认 Tangentry 中 Gateway 正在运行，`command` 是当前机器可执行文件的绝对路径，连接文件路径存在且可由同一用户读取。查看 WorkBuddy 的服务错误信息；不要公开其中的令牌或连接文件内容。
- 此方案适合本机桌面部署。容器或远程服务器内的 loopback 地址和文件路径不能直接由宿主机 WorkBuddy 使用；这里不提供跨主机接入方案。

参考：[WorkBuddy 官方 MCP 指引](https://www.workbuddy.cn/docs/workbuddy/From-Beginner-to-Expert-Guide/Function-Description/MCP-Guide)、[WorkBuddy 连接器开发文档](https://open.workbuddy.cn/docs/connector)。后者描述的是开发者提交的连接器包，与此处用户手动配置的方式不同。

# OpenAgent.Chat

Vue 3 工作台与 ASP.NET Core 10 服务同源部署。生产镜像只运行 .NET 10，由 Kestrel 提供静态页面、登录会话和流式 API 转发。Node.js 用于构建前端和运行测试。

## 代码入口

- [src/features](src/features) 按业务域组织 API、状态和界面。各域只依赖本域和 [shared](src/shared)，跨域协作由 [app](src/app) 组合或通过回调传入。依赖规则见 [边界测试](src/moduleBoundaries.test.ts)。
- [浏览器请求](src/shared/api/http.ts) 访问同源服务。[服务入口](server/Program.cs) 处理登录路由，[OIDC 客户端](server/OidcClient.cs) 对接身份提供方，[会话管理](server/Sessions.cs) 保存凭据，[代理](server/RouterProxy.cs) 转发到 Router。

## 工作台导航和状态

- Vue Router 使用 Hash 路由。支持 `#/chat/:conversationId`、`#/files`、`#/tasks/:turnId?conversation=会话ID`、`#/settings/agents`、`#/settings/models`、`#/settings/mcp` 和 `#/diagnostics`。任务链接保留会话 ID，任务离开列表首页后仍可回读轮次。资源权限由服务端校验。
- Pinia 的 [工作台状态](src/app/workspace.ts) 管理身份、Agent 列表、聊天选择和任务刷新。[授权目录](src/app/useWorkspaceCatalog.ts) 负责刷新模型和运行时。编辑器草稿留在各功能域，切换设置、取消或保存不主动切换聊天 Agent。
- 在 Skill、MCP、RAG 各自的设置页管理「可用范围」。可指定多个 Agent，明确选择全部 Agent 时范围存为空数组。只有范围内的 Agent 能看到并选用该资源，运行时仍会检查范围和调用权限。
- 在「MCP 配置」点击服务行的「工具」，按工具名或参数名查找，查看参数定义。试调用可选择可用范围内的 Agent，用表单或 JSON 输入参数，确认后才执行。结果只显示是否成功、耗时与内容块数。已有配置停用的工具保留在列表中，仅可查看参数。
- 在 Agent 的「资源选用」中，点各组的「添加」打开弹窗，支持搜索、跨页勾选和查看已选项。添加、移除和撤销先在本地暂存，点「保存配置」后与基础信息一起提交。选用变更只更新当前 Agent 的配置版本，资源的可用范围和 Skill 版本保持原样。
- 点击「移除」或「移除全部」时会弹窗确认。取消则保留原行，确认后对应行立即从表格消失。可通过「查看变更」逐项撤销，点「保存配置」才会提交。
- 新 Agent 默认不选用资源。旧 Agent 未设置选用清单的类别沿用原来的自动加载规则。手动修改并保存某一类后，该类只加载清单内仍然有权使用的资源，空清单表示该类全部不选。RAG 使用服务端返回的 `selectionKey` 区分不同来源的同名实例。部署时请先更新所有 Engine 实例，再更新 Chat，旧版 Engine 会忽略选用清单。
- Skill 列表只读展示状态和版本，支持按文件类型和发布状态筛选。在「编辑」中选择草稿、待审核或已发布，保存后生效。新建默认草稿，旧记录缺少字段时按已发布、版本 1 展示。每次成功保存内容、状态、可用范围或重传时，后端自动递增版本。发布状态标记进度，原有调用权限和启用标记独立生效。RAG 保留启用开关，编辑可用范围时校验来源 Agent 的配置版本。
- 新建 Agent、模型配置、运行时或 Markdown Skill 时，重名会保留草稿，已有配置保持原样。直接上传文件仍可更新同名 Skill 包。删除 Skill 时会核对列表中的版本和包摘要。请先升级配套后端，以便在多个窗口同时操作时也能检测冲突。
- Agent 基础信息可设置草稿、待审核、已发布。状态不影响访问权限。每次保存成功后，配置版本按服务端回包更新，从 1 开始自动递增。
- [流式控制器](src/features/chat/useChatStreaming.ts) 管理请求、重试和订阅。[事件处理](src/features/chat/turnReducer.ts) 更新当前轮次，[历史合并](src/features/chat/conversationReconciler.ts) 负责回读。已开始的轮次断流后，可恢复订阅。服务端确认仍在运行时禁止重复发送。步骤耗时只展示接口返回的值。
- 任务中心和执行步骤依赖支持对应接口的 OpenAgent 版本。旧版本缺少任务接口时保留页面加载错误及重试入口。

## 本地开发

使用 .NET 10 SDK、Node.js 22.14+ 和 package.json 指定的 pnpm。运行测试还需 `openssl` 命令生成临时自签证书。先准备一个可访问的 Development Router，然后运行

```bash
corepack enable
pnpm install --frozen-lockfile
cp .env.example .env.local
pnpm dev
```

开发命令先构建页面，再启动 .NET 服务。修改 Vue 代码后重新构建页面，或在另一终端运行 `pnpm exec vite build --watch`。打开 http://localhost:5173 。将 http://localhost:5173/auth/callback 注册为 OIDC 回调地址。

本地启动时按进程环境变量、`.env.local`、项目根目录 `.env` 的优先级读取配置。根目录 `.env` 只读取 `OPENAGENT_CHAT_*` 和 `OPENAGENT_ALLOW_INSECURE_TLS`。Basic 模式通过 Chat 的 `POST /auth/login/password` 验证账号，Chat 调用后端 `GET /api/v1/agent/me`，凭据仅保存在服务端会话。JwtBearer 模式需要填写下表的 OIDC 配置。Cookie 始终设置 Secure。如浏览器不接受 HTTP localhost 上的 Secure Cookie，或 IdP 要求 HTTPS，请使用受本机信任的 localhost 证书，配置 `OPENAGENT_CHAT_TLS_CERT`、`OPENAGENT_CHAT_TLS_KEY` 文件路径及 `OPENAGENT_CHAT_PUBLIC_ORIGIN=https://localhost:5173`，并同步调整 IdP 回调地址。修改环境变量后重启开发进程。

## SSO 和运行时配置

配套 Compose 从 `deploy/openagent/.env` 读取 `Authentication__Mode`、`Authentication__Authority`、`Authentication__ClientId` 和 `OPENAGENT_ALLOW_INSECURE_TLS`。在同一个共享文件中填写 Chat 公开地址和可选参数。可选的 `deploy/openagent/chat/.env` 可覆盖 `chat.keys` 列出的同名字段，适合单独存放客户端密钥。独立启动时使用下表的运行时变量。

以 `https://chat.example.com` 为例，在 IdP 注册支持 Authorization Code + PKCE S256 的客户端，使用 query 回调模式。注册登录回调 `https://chat.example.com/auth/callback` 和退出返回地址 `https://chat.example.com/`。退出参数 `post_logout_redirect_uri` 取 `OPENAGENT_CHAT_PUBLIC_ORIGIN` 的根地址，保留非默认端口和末尾的 `/`。给客户端授予 Router 需要的 API scope 和 audience，保留现有租户、角色及用户声明映射。启用 Refresh Token，按提供方要求申请相应 scope。

| 环境变量 | 用途 |
| --- | --- |
| `OPENAGENT_CHAT_AUTH_MODE` | 必填，与后端 `Authentication__Mode` 一致。`Basic` 显示密码表单，`JwtBearer` 显示企业登录入口。 |
| `OPENAGENT_CHAT_PUBLIC_ORIGIN` | 浏览器访问的完整源，含非默认端口，不含路径。生产使用 HTTPS。开发默认 `http://localhost:5173` |
| `OPENAGENT_CHAT_ROUTER_URL` | Chat 服务端可达的固定 Router 基址，可含网关前缀。建议 HTTPS，HTTP 仅限可信内部网络。开发默认 `http://127.0.0.1:5001` |
| `OPENAGENT_ALLOW_INSECURE_TLS` | 默认 false。仅在受控测试环境临时设为 true，跳过 Chat 服务端访问 OIDC 和 Router时的 HTTPS 证书校验。浏览器仍校验证书。生产环境应安装受信任的 CA |
| `OPENAGENT_CHAT_OIDC_AUTO_LOGIN` | 独立运行默认 false，配套 Compose 默认 true。无会话时尝试一次静默登录，主动退出后暂停 |
| `OPENAGENT_CHAT_OIDC_ISSUER` | 对应 Router 信任的签发方，例如 `https://sso.example.com/realms/openagent`。Chat 服务端用它发现端点及 JWKS |
| `OPENAGENT_CHAT_OIDC_CLIENT_ID` | 已注册的 OIDC 客户端 ID |
| `OPENAGENT_CHAT_OIDC_REQUIRED_ROLE` | 默认不限制。配置单个角色后，登录和续期都要求签名有效的 JWT 访问令牌（`at+jwt` 或 `application/at+jwt`），受众包含客户端 ID、主体与 ID 令牌一致、`role` 声明中包含该角色（区分大小写）。角色变更在下次换取令牌时生效。仅限 JwtBearer，不能代替上游 API 授权。 |
| `OPENAGENT_CHAT_OIDC_CLIENT_SECRET` | 机密客户端使用 client_secret_basic，公共客户端留空。仅在运行时注入，禁止使用 VITE_ 前缀 |
| `OPENAGENT_CHAT_OIDC_LOGOUT_HINT` | 默认 false。要求 RP-Initiated Logout 提示令牌的提供方设为 true。退出时以经过验证的 id_token_hint 替换 client_id。退出端点及反向代理必须屏蔽查询串日志 |
| `OPENAGENT_CHAT_OIDC_REQUIRE_RESPONSE_ISSUER` | 默认 false。提供方保证在授权响应中返回 iss 时可开启。无论此值如何，已返回的 iss 都必须唯一且与配置完全一致 |
| `OPENAGENT_CHAT_OIDC_SCOPES` | 空格分隔，默认 `openid profile email`，必须包含 `openid` |

## 请求和会话

- SPA 调用 `GET /auth/session` 获取登录模式、会话状态及已登录会话的 CSRF 随机值。浏览器只在内存中持有这个校验值。访问凭据、刷新凭据及 PKCE verifier 留在 Chat 服务端。
- `OPENAGENT_CHAT_LOGIN_FLOW_CAPACITY` 控制每个 Chat 进程可保留的待完成登录数，默认 2000。满额时先清理过期记录，再替换最早的待完成登录。被替换的浏览器需要重新发起登录。已建立的会话不受影响。
- `POST /auth/login` 创建有效期 5 分钟的一次性登录记录，返回 IdP 跳转地址。浏览器跳转到 IdP 后通过 `GET /auth/callback` 返回。Chat 服务端校验登录 Cookie、state、nonce 和 ID Token 签名等，成功后签发新的随机会话 ID。Cookie 使用 `__Host-` 前缀、HttpOnly、Secure、SameSite=Lax 和 Path=/。
- 浏览器 API 需要 `X-OpenAgent-Request: 1`，写入还需 Origin 与 OPENAGENT_CHAT_PUBLIC_ORIGIN 一致。已登录的代理请求和退出操作必须携带对应会话的 `X-CSRF-Token`。不开放跨域访问。回调与存活探针有独立入口。
- Chat 服务端仅转发 `/api/v1/agent/*`、`/api/v1/admin/*`、`/health`、`/ready` 和 `/health/report`。Router 用当前用户的 Access Token 判定身份、租户、角色及 ACL。前端继续通过 `/api/v1/agent/me` 读取身份。浏览器不能指定上游、覆盖认证头或指定租户。
- 有刷新凭据时，下一个请求会在 Access Token 临近到期时触发续期。同一会话的并发请求共享刷新结果。已建立的 SSE 不受续期干扰。授权拒绝或 Router 返回 401 时结束会话，403 保留会话。已启用自动登录时可尝试一次静默恢复，仅为同一租户和用户恢复会话选择。明确的临时错误会短暂退避，响应丢失时不会复用可能已轮换的凭据。退出时先关闭本地会话，再尝试撤销最新凭据。不重放聊天、上传等写请求。
- `POST /auth/logout` 先删除会话并清理 Cookie，再按 IdP 支持情况尝试撤销 Refresh Token 和跳转到结束会话端点。跳转使用 client_id，部分 IdP 会显示退出确认页。下次登录请求带上 `prompt=login`。
- Chat 不自动追加 offline_access。SignaCore 可为服务端机密客户端开启刷新，配置相应密钥并请求 openid profile offline_access。Keycloak 使用普通在线会话即可，无需离线权限。以提供方的过期和撤销策略为准，未返回刷新令牌时只使用当前访问凭据。
- **单实例部署**。会话在进程内存中存放，空闲 8 小时后失效，成功的交互式 API 请求会延长此期限，持续使用没有额外的 8 小时上限。Basic 没有刷新令牌，每次由 Router 校验。状态检查、健康探测和后台任务角标不会续期。最多同时保存 10,000 个登录会话与 2,000 个待回调记录，定期清理。进程重启、滚动替换会要求重新登录。当前没有共享会话库，不能在多副本间随机分发请求。

## 构建与部署

```bash
pnpm check       # .NET 集成测试、Vitest、vue-tsc 和 Vite 生产构建
pnpm exec playwright install --only-shell chromium  # 首次运行浏览器验证前安装
pnpm e2e         # 使用上一步 check 构建的 dist，模拟 API 和登录会话
pnpm preview     # 从 .env.local 和 .env 读取 SSO 配置，运行生产服务
# 已通过环境变量配置时也可直接 pnpm start
docker build -t openagent-chat:local .
```

生产环境示例 `.env.production` 如下。替换示例域名与客户端信息，密钥通过部署平台注入。容器内的 localhost 仅指向容器自身。

```dotenv
OPENAGENT_CHAT_AUTH_MODE=JwtBearer
OPENAGENT_CHAT_PUBLIC_ORIGIN=https://chat.example.com
OPENAGENT_CHAT_ROUTER_URL=http://router:5001
OPENAGENT_CHAT_OIDC_ISSUER=https://sso.example.com/realms/openagent
OPENAGENT_CHAT_OIDC_CLIENT_ID=openagent-chat
OPENAGENT_CHAT_OIDC_SCOPES=openid profile email
```

```bash
docker run --rm --env-file .env.production -e OPENAGENT_CHAT_OIDC_CLIENT_SECRET \
  --network openagent -p 127.0.0.1:8090:8080 openagent-chat:local
```

示例假设 Router 已加入名为 `openagent` 的 Docker 网络。将入口的 HTTPS 流量全部转发到 `127.0.0.1:8090`，保留 Origin、Cookie、请求路径及查询参数。容器固定监听 8080，通过宿主机端口映射或反向代理调整外部端口。入口不要记录回调查询串、Cookie 或认证头。禁用 API 缓存、SSE 缓冲和上传缓冲，按附件上限配置请求体大小及超时。以已有 TLS 站点中的 Nginx 为例

```nginx
location / {
    proxy_pass http://127.0.0.1:8090;
    proxy_http_version 1.1;
    proxy_buffering off;
    proxy_request_buffering off;
    proxy_read_timeout 600s;
    client_max_body_size 110m;
    access_log off;
}
```

`GET /health/live` 仅检查 Chat 进程。登录后从设置页验证 Router Live、Ready、健康报告、当前身份、Agent 目录和会话。CI 还会构建镜像并检查 SPA 深链接、静态资源、匿名请求和 CSRF 拒绝路径。自动化集成测试使用本地模拟 IdP 和 Router，无需外部账号或服务。

通过验证的 main 提交发布为 `ghcr.io/philfanzhou/openagent.chat:sha-<完整提交号>`。版本标签发布对应镜像。只有正式版标签更新 `ghcr.io/philfanzhou/openagent.chat:latest`，RC 和普通 main 提交不移动该标签。也可以从 [Releases](https://github.com/philfanzhou/OpenAgent.Chat/releases) 下载镜像归档和校验文件，运行 `sha256sum -c openagent-chat.tar.gz.sha256` 后执行 `docker load -i openagent-chat.tar.gz`。

版本归档保留提交号和版本号两个本地标签，不自动覆盖 `openagent-chat:latest`。在 OpenAgent 部署目录中，用 `docker tag openagent-chat:1.2.3-rc.1 openagent-chat:latest` 选择已加载的 RC，再执行 `scripts/deploy.sh app`。请替换为实际版本。若是旧归档，请使用 `docker load` 输出的标签。

项目采用 [MIT 许可证](LICENSE)。

### OIDC 兼容性验证

使用授权码和 PKCE。精确登记 `{OPENAGENT_CHAT_PUBLIC_ORIGIN}/auth/callback` 与退出地址 `{OPENAGENT_CHAT_PUBLIC_ORIGIN}/`。直接登录客户端使用独立受众。可从 `openid profile` 开始，仅在提供方已启用离线续期时添加 `offline_access`。开启退出提示会将已验证的 ID Token 经浏览器带至身份提供方退出地址，需先确认该地址受信任且提示令牌尚未过期。仅本地退出成功时，身份提供方的登录会话可能仍然有效。Basic 模式无需这些参数。运行 `pnpm check` 验证两种模式。

### Optional automatic OIDC login

Set `OPENAGENT_CHAT_OIDC_AUTO_LOGIN=true` to try one top-level OIDC code flow with `prompt=none` when no local session is available. A provider requiring interaction returns to the manual sign-in screen. Explicit logout suppresses the attempt. The default is off. Basic ignores this option.

Same-origin sign-in applications may rotate an opaque Secure HttpOnly `__Host-browser-context` cookie and notify the `browser-session` broadcast channel on account changes. Use `active-` plus fresh randomness after login and a different prefix during transitions and logout. Chat rejects stale sessions and callbacks. No cookie value grants access. Other providers need no marker. Without this optional integration, a valid local session lasts until logout or expiry.

## First-party sign-in

JwtBearer defaults to Redirect, including existing Keycloak discovery, PKCE, automatic login and provider logout. Basic stays independent. To offer a local form, set `OPENAGENT_CHAT_LOGIN_MODE=Inline` on the server. It requires the private embedded v1 protocol, a confidential registration, HTTPS public origin, exact HTTPS issuer, verified TLS and `OPENAGENT_CHAT_OIDC_SCOPES=openid profile offline_access`. If needed, point `OPENAGENT_CHAT_EMBEDDED_BASE_URL` at a different trusted private HTTPS origin serving the interaction, token and signing key endpoints. Keep both origins path-free. No other application is required.

Only expose same-origin POST /auth/inline/start, /auth/inline/continue and /auth/inline/cancel in addition to the session, logout and normal application routes. Never expose identity routes or log request bodies, cookies or proofs. Password and SMS actions follow server policy. Inline disables silent redirects. A signed direct access token, matching ID token, any configured required role, and a matching user and tenant from Router are required. Use a trusted private Router network or HTTPS.

Set `OPENAGENT_CHAT_GRANT_DIRECTORY` to an absolute writable persistent directory outside web content, mounted at /home/app/grants for the image. Supply `OPENAGENT_CHAT_GRANT_KEY` as a dedicated random 32-byte base64 secret. Use one instance per directory. Sessions are in memory. A restart signs users out and the worker closes outstanding grants using encrypted records. Monitor closure warnings and disk usage. Before switching mode, keys, issuer or registration, stop new logins, sign out users and drain remaining .grant files with the original configuration. Never delete pending records to clear a startup error.

### Optional same-origin handoff

Enable only for Inline installations that share one trusted browser origin. Set `OPENAGENT_CHAT_SSO_ENABLED=true`, `OPENAGENT_CHAT_SSO_SITE_COOKIE` to a host-only login generation cookie name, and configure one or more sources. For each index starting at 0 set the following environment variables.

| Name | Value |
| --- | --- |
| OPENAGENT_CHAT_SSO_SOURCES__0__ENDPOINT | Exact private HTTPS session approval endpoint |
| OPENAGENT_CHAT_SSO_SOURCES__0__COOKIE | Source application browser cookie name |
| OPENAGENT_CHAT_SSO_SOURCES__0__KEY | Unique random 32-byte base64 secret shared only with that source for this target |

Both cookies use the __Host- prefix, Secure, HttpOnly and 32 random bytes encoded as unpadded base64url. Replace the generation on fresh login. Authorize each source → target pair separately at the embedded issuer. No bridge is configured by default. Basic and Redirect ignore these settings.

The browser checks GET /auth/session. When handoff is offered, it sends a same-origin POST to /auth/inline/start with X-OpenAgent-Handoff and X-OpenAgent-Request both set to 1. Preserve Origin and Sec-Fetch-Site. The server POSTs JSON to the configured source. Fields are target (client ID), browser and site (base64url SHA-256 of the respective cookie values), reference (embedded transaction for approval or null for status) and time (Unix seconds). X-SSO-Proof is standard base64 HMAC-SHA256 of the exact body bytes under the source key. Do not forward cookies or bearer credentials. Gate the endpoint by private network policy and reject unmatched targets, stale timestamps, invalid proofs and inactive sessions. The source approves the transaction using its own authenticated session. Return 200 with JSON subject and ticket (single-use, or null for a status check), or 401/403 on denial. Never log request or response bodies.

The browser receives only its usual local session and anti-forgery value. Admission still checks subject, role and Router identity. Invalid sources fall back to the login form. Each linked request checks the source, and the workspace polls every five seconds while active. Loss of the source invalidates the linked session. Chat logout blocks automatic handoff for that browser generation. Password sessions remain independent. To roll back, disable the feature, drain grants, then retire source registrations.

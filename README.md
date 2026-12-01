# OpenAgent.Chat

Vue 3 + TypeScript + Vite 单页工作台。支持连接 OpenAgent Router 或直连 Engine：Router 负责意图选路、Engine 服务发现和第三方 Agent 转发；直连模式用于单 Engine 开发联调。

## 本地开发

```bash
pnpm install
pnpm dev
```

登录页默认连接 Router `http://localhost:5001`。Development 可填写任意非空账号密码建立 Basic 联调身份；该方式不校验真实密码，不能用于生产。Production 使用企业 IdP 的 OIDC Authorization Code + PKCE，API 仅接受经过 issuer、audience、签名和有效期校验的 JWT Bearer token。

连接地址、模式与租户配置可保存在 `localStorage`；凭据、OIDC 临时参数、access token 和 refresh token 只进入当前标签页的 `sessionStorage`。OIDC 会在 access token 到期前自动续期，token 绑定到登录时的服务地址，切换地址必须重新登录；退出会清除 token、OIDC state/PKCE verifier、会话数据与未发送内容。

## 验证

```bash
pnpm test
pnpm build
```

工作台内的“健康检查”页会从浏览器验证当前 Router 或 Engine 的 Live、Ready、Agent Catalog、Identity 和 Conversations。架构、接口和安全边界见 [平台工作台文档](https://github.com/philfanzhou/OpenAgent/blob/dev/docs/modules/chat-workspace.md)。

## 生产边界

生产环境必须通过 Router 接入可验证的企业身份提供方。登录页不解释角色、Agent ACL 或租户权限；401 会清理会话并跳转登录，403 保留身份并展示禁止访问状态。直连 Engine 会绕过 Router 的意图识别、服务发现、外部 Provider 和 Router 权限边界，只适合受控网络或开发联调。

## 容器镜像

```bash
docker build -t openagent-chat:local .
docker run --rm -p 8090:80 openagent-chat:local
```

打开 http://localhost:8090，在登录页选择 Router 或 Engine 并填写服务地址。同一镜像可以用于多个部署环境。

CI 在 pull request 上执行单元测试、类型检查、生产构建和 Nginx 容器冒烟测试。通过验证的 main 提交发布为 `ghcr.io/philfanzhou/openagent.chat:sha-<完整提交号>`。推送 `v` 开头的版本标签时发布对应版本镜像。也可以从 [Releases](https://github.com/philfanzhou/OpenAgent.Chat/releases) 下载镜像归档和校验文件，运行 `sha256sum -c openagent-chat.tar.gz.sha256` 再执行 `docker load -i openagent-chat.tar.gz`。

项目采用 [MIT 许可证](LICENSE)。

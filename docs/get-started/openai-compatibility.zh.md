# OpenAI API 兼容性支持

## 概述

Gemini CLI 现已支持与 OpenAI 兼容的 API 后端集成，允许您使用任何实现 OpenAI Chat
Completions API 标准的 LLM 后端。这包括 Vert

ex AI（OpenAI 兼容模式）、Azure
OpenAI、带有 OpenAI 兼容包装器的本地 LLM 等服务。

## 功能特性

### 支持的能力

- ✅ **流式和非流式响应**
- ✅ **工具调用（函数调用）**
- ✅ **系统指令**
- ✅ **温度控制**
- ✅ **Token 使用量追踪**
- ✅ **多轮对话**
- ✅ **自定义身份验证头**
- ✅ **思考签名保留**（适用于兼容的后端）

### 限制

- ❌ **嵌入生成**：不支持（请使用原生 Gemini API 进行嵌入）
- ⚠️ **Token 计数**：基于字符数估算（4 字符 ≈ 1 token）

## 配置

### 环境变量

要启用 OpenAI API 兼容性，请在 `.env` 文件中配置以下环境变量：

| 变量                 | 必需 | 描述                                  | 示例                        |
| -------------------- | ---- | ------------------------------------- | --------------------------- |
| `GEMINI_BASE_URL`    | 是   | OpenAI 兼容 API 端点的基础 URL        | `https://api.openai.com/v1` |
| `GEMINI_API_COMPAT`  | 是   | 必须设置为 `openai`                   | `openai`                    |
| `GEMINI_API_KEY`     | 是   | 用于身份验证的 API 密钥               | `sk-...`                    |
| `GEMINI_AUTH_HEADER` | 否   | 自定义身份验证头名称                  | `Authorization`（默认）     |
| `GEMINI_AUTH_SCHEME` | 否   | 身份验证方案（用于 Authorization 头） | `Bearer`（默认）            |
| `OPENAI_MODEL`       | 否   | 覆盖发送到 API 的模型名称             | `gpt-4`                     |
| `OPENAI_TOOL_CHOICE` | 否   | 强制工具使用行为                      | `auto`、`required`、`none`  |

### 配置示例

#### OpenAI

```bash
# .env 文件
GEMINI_BASE_URL=https://api.openai.com/v1
GEMINI_API_COMPAT=openai
GEMINI_API_KEY=sk-your-openai-api-key-here
OPENAI_MODEL=gpt-4-turbo
```

#### Azure OpenAI

```bash
# .env 文件
GEMINI_BASE_URL=https://your-resource.openai.azure.com/openai/deployments/your-deployment-name
GEMINI_API_COMPAT=openai
GEMINI_API_KEY=your-azure-api-key
GEMINI_AUTH_HEADER=api-key
```

#### Vertex AI（OpenAI 兼容模式）

```bash
# .env 文件
GEMINI_BASE_URL=https://your-project.aiplatform.googleapis.com/v1/projects/PROJECT_ID/locations/LOCATION
GEMINI_API_COMPAT=openai
GEMINI_API_KEY=your-vertex-ai-token
GEMINI_AUTH_HEADER=Authorization
GEMINI_AUTH_SCHEME=Bearer
```

#### 本地 LLM（例如，带 OpenAI 兼容性的 Ollama）

```bash
# .env 文件
GEMINI_BASE_URL=http://localhost:11434/v1
GEMINI_API_COMPAT=openai
GEMINI_API_KEY=ollama  # 某些实现不需要真实密钥
OPENAI_MODEL=llama3
```

## 安装与设置

### 先决条件

1. **Node.js**：版本 20 或更高
2. **Gemini CLI**：已安装并可访问
3. **OpenAI 兼容的 API**：访问支持 OpenAI Chat Completions API 的端点

### 设置步骤

1. **在项目目录中创建或编辑 `.env` 文件**：

   ```bash
   cd your-project-directory
   touch .env
   ```

2. **添加所需的环境变量**，如上面[配置示例](#配置示例)部分所示。

3. **验证配置**，运行：

   ```bash
   gemini --version
   ```

   如果配置正确，Gemini CLI 将使用您的 OpenAI 兼容后端处理所有请求。

### 企业网络配置

如果您在企业代理后面或使用自签名证书：

1. **设置 SSL 证书信任**（如果使用企业 CA）：

   ```bash
   export NODE_EXTRA_CA_CERTS=/path/to/corporate-ca-bundle.pem
   ```

2. **配置代理**（如果需要）：

   添加到您的 `.env`：

   ```bash
   GEMINI_PROXY=http://your-proxy:port
   ```

## 技术实现

### 架构

OpenAI 兼容层在 `packages/core/src/core/openaiCompatibleGenerator.ts`
中实现，提供：

1. **请求转换**：将 Gemini API 格式转换为 OpenAI Chat Completions 格式
2. **响应转换**：将 OpenAI 响应转换回 Gemini 格式
3. **工具调用处理**：在 Gemini 的 FunctionCall 和 OpenAI 的 tool_calls 之间映射
4. **流式支持**：实现服务器发送事件（SSE）解析以支持流式响应

### 关键组件

#### 请求映射

- **系统指令** → `system` 角色消息
- **用户/模型轮次** → `user`/`assistant` 消息
- **函数调用** → 带唯一 ID 的 `tool_calls`
- **函数响应** → 带 `tool_call_id` 的 `tool` 角色消息

#### 响应映射

- **`choices[0].message.content`** → `candidates[0].content.parts[0].text`
- **`choices[0].message.tool_calls`** → `candidates[0].content.parts` 带
  `functionCall`
- **`usage`** → `usageMetadata`

#### 思考签名支持

对于支持扩展元数据的后端（如 Vertex AI）：

- **`extra_content`** 字段被保留并映射到 Parts 中的 `thought_signature`
- **虚拟签名**在需要时使用官方的 `skip_thought_signature_validator`
  值生成以保证后端兼容性
- 工具调用 ID 在对话轮次中保持一致

### 流式实现

流式实现：

1. 从 `/chat/completions` 端点读取服务器发送事件（SSE）
2. 缓冲部分工具调用并逐步组装
3. 在文本块到达时立即生成
4. 在流结束时刷新完整的工具调用

## 使用示例

### 基本对话

```bash
gemini
```

然后自然交互：

```
You: 法国的首都是什么？
Assistant: 法国的首都是巴黎。
```

### 工具调用

工具会自动与支持函数调用的 OpenAI 兼容后端一起工作：

```bash
gemini "在代码库中搜索所有 TODO 注释"
```

助手将使用 `search_file_content` 工具查找 TODO。

### 自定义模型选择

按请求覆盖模型：

```bash
OPENAI_MODEL=gpt-4-turbo gemini "解释量子计算"
```

## 故障排除

### 常见问题

#### "Error creating contentGenerator"

**原因**：缺少或不正确的环境变量。

**解决方案**：验证 `GEMINI_BASE_URL`、`GEMINI_API_COMPAT=openai` 和
`GEMINI_API_KEY` 都已正确设置。

#### "OpenAI API error: 401 Unauthorized"

**原因**：无效或过期的 API 密钥。

**解决方案**：检查您的 `GEMINI_API_KEY` 是否正确并具有必要的权限。

#### "Error parsing SSE JSON"

**原因**：后端未返回格式正确的服务器发送事件。

**解决方案**：

- 验证您的 `GEMINI_BASE_URL` 指向 OpenAI 兼容端点
- 检查 `debug_sse_v2.log` 和 `debug_factory.log` 中的调试日志以获取详细信息

#### "params must have required property 'pattern'"

**原因**：LLM 在调用工具时未提供所有必需参数。

**解决方案**：这是第一次尝试时的预期行为。工具描述已优化以最小化此类情况，LLM 将使用正确的参数重试。

### 调试日志

调试日志将自动写入：

- **`debug_factory.log`**：ContentGenerator 初始化日志
- **`debug_sse_v2.log`**：流式响应日志

检查这些文件以获取有关请求和响应的详细信息。

### 网络调试

使用 `curl` 调试网络问题：

```bash
curl -X POST "https://your-api-endpoint/v1/chat/completions" \
  -H "Authorization: Bearer YOUR_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{
    "model": "gpt-4",
    "messages": [{"role": "user", "content": "Hello"}],
    "stream": false
  }'
```

## 高级配置

### 自定义头

对于需要自定义头的后端：

```bash
# .env
GEMINI_AUTH_HEADER=X-Custom-Auth
GEMINI_API_KEY=your-custom-token
```

### 模型覆盖

设置不同的默认模型：

```bash
# .env
OPENAI_MODEL=gpt-4-turbo-preview
```

### 工具选择控制

强制模型使用工具：

```bash
# .env
OPENAI_TOOL_CHOICE=required
```

## 最佳实践

1. **保护 API 密钥安全**：永远不要将 `.env` 文件提交到版本控制
2. **使用特定模型**：指定 `OPENAI_MODEL` 以获得一致的行为
3. **监控 token 使用量**：检查响应中的 `usageMetadata`
4. **优雅处理错误**：OpenAI 兼容后端可能具有不同的错误格式
5. **测试流式**：在生产使用之前验证流式是否适用于您的后端

## 安全注意事项

### API 密钥管理

- 将 API 密钥存储在 `.env` 文件中，而不是代码中
- 使用特定于环境的 `.env` 文件（`.env.local`、`.env.production`）
- 定期轮换密钥

### 企业环境

- 对企业 CA 使用 `NODE_EXTRA_CA_CERTS`
- 为代理要求配置 `GEMINI_PROXY`
- 验证 SSL 证书是否正确信任

### 网络安全

- 在生产中始终使用 HTTPS 端点
- 验证 `GEMINI_BASE_URL` 指向受信任的域
- 监控 API 使用情况以检测异常

## 迁移指南

### 从原生 Gemini API

1. 添加三个必需的环境变量
2. 可选地将 `OPENAI_MODEL` 设置为您首选的模型
3. 不需要代码更改

### 从 OpenAI SDK

1. 删除 OpenAI SDK 依赖项
2. 使用 OpenAI 兼容模式配置 Gemini CLI
3. 使用 `gemini` 命令而不是 OpenAI SDK 调用

## 参考资料

- **OpenAI Chat Completions API**:
  https://platform.openai.com/docs/api-reference/chat
- **实现**：`packages/core/src/core/openaiCompatibleGenerator.ts`
- **配置工厂**：`packages/core/src/core/contentGenerator.ts`
- **工具描述**：[工具描述优化](../core/tool-description-optimization.zh.md)

## 未来增强

### 计划功能

- 流式嵌入支持
- 视觉模型支持（图像输入）
- 音频模型支持
- 使用模型特定分词器的更好 token 计数
- 多后端回退支持

### 已知限制

- Token 计数是估算的，不精确
- 不支持嵌入
- 某些高级 Gemini 功能可能无法转换为 OpenAI 格式

## 支持

针对 OpenAI 兼容性特定问题：

1. 检查调试日志（`debug_factory.log`、`debug_sse_v2.log`）
2. 验证您的后端是否正确实现了 OpenAI Chat Completions API
3. 在 GitHub 上开启 issue，附带日志和配置（隐藏敏感数据）

有关一般 Gemini CLI 支持，请参阅 [FAQ](../faq.md)
和[故障排除](../troubleshooting.md)指南。

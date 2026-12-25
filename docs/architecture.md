# 当前架构与数据约束

Web 使用 Next.js，后端 FastAPI，数据通过 SQLAlchemy/Alembic 进入 PostgreSQL；Celery 使用 Redis 协议连接 Valkey。存储为本机内容寻址文件适配器。Web 的服务端代理访问 API，读取临床资料与修改接口均需认证。

```mermaid
flowchart LR
    A[上传原始文件] --> B[不可变文件与 SHA256]
    B --> C[OCR 文本与完整结果]
    C --> D[严格结构化抽取]
    D --> E[Validator 与确定性解析]
    E --> F[IMPORTED 患者时间线]
    E --> G[UNRESOLVED 来源与诊断]
    F --> H[确定性处方对比]
    H --> I[脱敏病程分析与版本化作品]
```

摄取冻结：主要路径是 AI 理解、规则门控；原有 JNU 两类解析器仅作冻结 fallback/回归参考。验证在任何患者和就诊写入前运行。可追溯但未映射药名为 pending/canonical NULL；OCR 证据不可追溯的身份阻断。规格未知可以保持 NULL，不能猜克数。UNRESOLVED 不产生已提交临床行。相同来源 hash 和重试不得重复产生患者、就诊或处方。

PatientIdentity 保存加密身份，Patient 保存临床关联；患者匹配优先医院 + MRN 指纹。年龄属于本次 Encounter，来源 Document 与 Encounter 为多对一。原始证据、服务原始结果和衍生结果分别保留。衍生值可按版本重算，但不覆盖来源。

Prescription Diff 使用确定性算法：canonical 基础药身份匹配先于炮制；未归一化仅允许唯一的规范化原名精确匹配。`calculated_dose_g` 且 `dose_scope=per_decoction` 才比较；任何一侧未知即 UNKNOWN。炮制变化独立记录，重复歧义拒绝。

病程上下文只覆盖明确选定并排序的就诊，直接消费相邻确定性 diff。既往 AI 推断不能升格为来源事实。分析与写作严格验证证据键、就诊和 provenance；任何违规拒绝整体输出。写作保存追加 `apprenticeship_note_versions`，原文、AI 草稿、用户草稿、最终版永久保留。依据块保留来源就诊；老师口述必须有对应 student_note 证据。

## 代码组织

后端按职责分模块，行为与拆分前一致（拆分为纯移动，OpenAPI 前后逐字节相同）：

- `apps/api/app/api/routes/`：各资源的 HTTP 路由。师承作品路由 `routes/notes.py` 只保留路由与参数，具体逻辑在 `apps/api/app/api/notes/`（`context` 取数与去标识上下文、`evidence` 证据校验、`versions` 版本读写、`drafts` AI 草稿、`revisions` 用户修订、`listing` 列表与分页），请求/响应模型在 `apps/api/app/schemas/notes.py`。
- `apps/api/app/services/pipeline/`：摄取管线。`PipelineService` 仍是唯一入口（`process`），各阶段为同名包内的 mixin：`structuring`（结构化抽取）、`validation`（校验）、`domain`（患者/就诊写入）、`jobs`（阶段记录）、`review`（兼容审查项）、`batch`（批次计数同步）。摄取语义冻结，模块边界不改变任何判定。
- 列表类读取在数据库内分页与计数：患者目录用一条分组计数取就诊次数，兼容审查列表 `GET /api/v1/reviews` 返回 `{items,total,limit,offset}`，导入状态读取只在批次计数确有变化时写库。

Web（`apps/web`）：

- 读取经由内存缓存 `lib/query-cache.ts` 与 `lib/use-api-query.ts`：再次进入页面先显示上次内容，同时后台刷新。缓存只在浏览器内存中，不写入磁盘或本地存储；任何写请求后失效，401 与退出登录时清空。
- 颜色、字号、间距集中在 `app/globals.css` 的设计变量，深色主题是同一组变量的另一套取值；`tests/design-tokens.test.mjs` 禁止页面里出现零散色值。通用界面部件在 `components/ui/`（按钮、提示框、表单控件、页头、骨架屏）。
- `lib/api-types.gen.ts` 由 `scripts/generate_api_types.py` 从 API 的 OpenAPI 描述生成；后端测试在该文件过期时失败。尚未声明响应结构的接口列在该文件的 `UndeclaredApiResponses` 中。
- 患者工作区与作品编辑器按“数据逻辑 hook + 视图组件”拆分（`patients/[id]/` 下的 `use-*.ts` 与各面板文件）。

完整模型与迁移在 `apps/api/app/models/`、`apps/api/alembic/`。运行 API 的 `/openapi.json` 提供当前契约。工程测试使用合成 fixtures，不构成真实病例准确率分母。

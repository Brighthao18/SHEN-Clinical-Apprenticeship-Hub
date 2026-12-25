# 公开版决议与待定边界

| 编号 | 决定 | 范围与影响 |
| --- | --- | --- |
| OS-001 | Apache-2.0；版权 FU HAO | 允许个人/课题组修改与集成；第三方保留自己的许可；不包含医院数据、权重或商标授权 |
| OS-002 | 保留含身份 OCR 抽取的明确告知与逐服务确认，真实服务默认关闭 | 2026-10-05 确认；分析/写作继续脱敏。不新增脱敏抽取算法 |
| OS-003 | 独立公开历史，严格允许清单 | 不公开旧 Git 历史、运行报告、病例、密钥或生产导出；原仓库和数据保持原状 |
| OS-004 | 个人独立实例，课题组各自部署 | 不增加多用户、共享账户协作或同机正式多实例承诺 |
| OS-005 | 合成 demo 与正式环境分离 | demo 固定公开密钥，localhost:3200；后端 internal 网络，Web 单独入口网络；正式本机生成新密钥 |
| OS-006 | 公开部署使用 Valkey / Redis 协议 | Celery/客户端不改协议；必须验证 broker、backend、持久性、重试和过期；不替换现有真实部署 |
| OS-007 | 公开仓库命名为 SHEN-Clinical-Apprenticeship-Hub | 2026-10-05，按用户要求突出一站式临床师承知识管理；保留 SHEN 品牌与现有功能边界，不改写已发布版本的标签和附件 |

现有冻结边界：摄取/Validator、身份和剂量、Vision 白名单与一次调用、确定性处方 Diff、单次小上下文纵向分析、追加写作版本均保留。traceable 未映射药名为 pending，不可追溯药名阻断。保守日常导入不设20–30例前置门槛；准确率只基于明确确认的 Gold，工程测试不是临床指标。

待独立决定：新医院语义、新平台/模型、多人协作、公网配置、RAG/相似医案/老师规律分析。每项需定义输入、范围、临床风险、合成反例和验收，不在本次打包中静默开启。

2026-10-05，用户要求上传发布，公开源码仓库确定为 [Brighthao18/SHEN-Clinical-Apprenticeship-Hub](https://github.com/Brighthao18/SHEN-Clinical-Apprenticeship-Hub)，原名称为 Brighthao18/SHEN，私密漏洞报告入口已启用。发布保持 v0.2.0-rc.1 预览版定位，只上传审阅过的源码、校验清单与合成验收附件；原私有项目、真实资料和容器镜像不上传。GitHub 执行与公开版本状态以仓库 Actions 和 Releases 为准。

2026-12-25，拆分模块时发现一处既有缺陷：`apps/api/app/services/pipeline/review.py` 的 `_field_path_for_reason` 以 `("document.ingestion")` 作为默认值，这是字符串而不是单元素元组，因此未列入 `_CRITICAL_FIELDS_BY_REASON` 的原因代码会得到字段路径 `"d"`，而不是 `"document.ingestion"`。该值只写入兼容审查记录的 `field_path`（“记录位置”），不影响患者、就诊、处方或剂量的写入判定；未解决台账的 `critical_fields_affected` 一直使用正确的元组，不受影响。

同日决定如下。这是对冻结摄取路径的一处明确、有记录的例外，不是静默改动：

- 修正：默认值改为 `("document.ingestion",)`。此后由未列入对照表的原因代码新建的审查记录，`field_path` 为 `document.ingestion`。已列入的原因代码取值不变；通过/未解决的判定、患者匹配、剂量和任何临床写入都不变。合成反例是 `apps/api/tests/test_pipeline_paths.py` 的 `test_unmapped_reason_code_records_document_level_field_path`。
- 既有记录保持原样：不回填，不新增数据迁移，也不新增修正命令。`review_items.field_path` 为 `d` 的既有记录按 `document.ingestion`（整份资料，没有具体字段）理解；其他写入方都使用完整路径，`d` 只可能来自这处默认值。
- 理由一：校验策略 6.1.0 的全部 25 个阻断原因代码都已列入对照表，当前公开代码自身不会传入未列入的原因代码，这类记录只可能来自对照表之外的代码。
- 理由二：这类记录只在资料以 UNRESOLVED 结束时建立，而兼容审查列表和工作台计数不包含 UNRESOLVED 资料。资料离开 UNRESOLVED 之前，这条记录必然已经关闭：显式 reprocess 会先关闭该资料全部未处理的审查记录，处理接口只在该资料的未处理记录全部关闭后才改变资料状态，重试接口不接受 UNRESOLVED 资料。网页只列出未处理记录，所以网页并不会显示这些记录（先前“显示在记录位置”的说法据此更正）；只有资料离开 UNRESOLVED 之后，经认证接口 `GET /api/v1/reviews?status=resolved` 才读得到。已用合成资料核对。
- 理由三：没有任何判定读取该值；同一资料不会出现新旧两条未处理记录并存。改写已保留的诊断记录没有可见收益。
- 核实与日后变更：可在本机实例只读执行 `SELECT count(*) FROM review_items WHERE field_path = 'd';`，结果只有计数。日后若要修正这些记录，须另行决定，并做成先 dry-run 再 apply 的显式命令，不通过迁移。

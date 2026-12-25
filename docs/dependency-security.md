# 依赖安全审阅

2026-10-05，针对本候选锁文件运行 pip-audit 2.10.1 和 pnpm audit。初始审计发现 PyJWT、Next.js 以及 brace-expansion 的已知问题；分别更新到 PyJWT 2.15.1、Next.js/eslint-config-next 16.3.8，锁定 brace-expansion 1.1.21/5.0.12，并重新运行认证、后端、前端及容器检查。没有修改临床算法。

2026-10-06，pnpm audit 新报告 `source-map-js@1.2.1` 的 [GHSA-68fv-2mgg-jv7q](https://github.com/advisories/GHSA-68fv-2mgg-jv7q)（high，索引 source map 偏移可阻塞事件循环），生产路径为 next -> postcss -> source-map-js。按 brace-expansion 先例以 override 锁定已修复的 1.2.2：锁文件只改该包；用 `scripts/update_notices.py` 的同一生成函数只更新该组件的 inventory、SBOM 与许可文件，下载包经注册表与锁 integrity 双重校验，许可仍为 BSD-3-Clause 且许可原文与 1.2.1 逐字节相同。

2026-12-25，pnpm audit 的 production 审计新报告 12 项（2 critical、2 high、8 moderate），CI 的审计步骤因此在任何提交上失败（包括 main）：Next.js 16.3.8 的 10 项（修复版本分别为 >=16.4.1 与 >=16.4.5，含未认证远程代码执行与拒绝服务）、`sharp` <0.35.5 的 librsvg 问题，以及 `semver` 的正则拒绝服务 [GHSA-rfgr-cjwv-66j6](https://github.com/advisories/GHSA-rfgr-cjwv-66j6)。处理方式：Next.js/eslint-config-next 升级到同一主版本内最近的已修复小版本线的最新补丁 16.4.6（随之带入 sharp 0.35.6）；按 brace-expansion 先例以 override 锁定 semver 6.3.2 与 7.8.6。锁文件恰好替换 41 个包（next、@next/*、eslint-config-next、sharp、@img/*、semver），没有新增或移除其他包；清单、SBOM 与许可证文本只更新这 41 个组件，使用 `scripts/update_notices.py` 的同一生成函数（tarball 与注册表及锁文件完整性核对），保留文件的 CRLF 字节。tarball 内不含许可证文本的 21 个组件（@next/*、eslint-config-next、@img/sharp-libvips-*）沿用既有做法，取上游仓库对应提交的许可证文本；文本与旧版本逐字节相同，许可证表达式均未变化。升级后重新运行了类型检查、lint、单元测试、构建与本地端到端测试。

更新后的 Python runtime/dev 审计和前端 production 审计均未报告已知问题。它们是特定审计来源和日期的结果，不证明不存在未知漏洞，也不覆盖基础镜像全部系统组件。

完整前端开发依赖仍有 `braces@3.0.3` 的 [GHSA-vfj7-8cjw-p6xm](https://github.com/advisories/GHSA-vfj7-8cjw-p6xm)：深嵌套 glob 可耗尽栈。注册表尚未发布建议的 3.0.4。本项目锁中的路径为 eslint-config-next -> eslint-plugin-next -> fast-glob -> micromatch -> braces，仅用于开发 lint；生产依赖审计没有该路径。预览版保留精确记录：不把外部输入用作 lint glob，CI 有时间限制，待上游修复版发布后更新。未通过宽泛忽略或降低风险等级制造“全依赖零漏洞”的结论。

固定摘要的 Python/Node/PostgreSQL/Valkey 镜像及最终应用 rootfs 另有版本/SBOM 清单；本轮不宣称完成全基础镜像 CVE 审计。源码包不包含 node_modules、系统镜像或模型权重。公开发布时重新审计并检查其当日修复状态。

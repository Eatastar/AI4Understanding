# AI4Understanding 改进与验收 / Roadmap

**2026-12-12 · 本机审查**　优先保护资料和正在阅读的位置，其次处理妨碍阅读与整理的操作。功能范围见[项目总纲](PROJECT.md)。旧版建议折叠在文末。

## 当前优先级

| 顺序 | 状态 | 对用户的影响 | 下一次验收 |
| --- | --- | --- | --- |
| P0 | 升级兼容性已提示，降级存在限制 | preview.96 的校验器不接受新版手写笔记上的连续追问 | 保留升级前完整备份。每次改存储时在隔离库验证旧库升级、新库导出与空白恢复。明确列出无法降级的记录类型 |
| P0 | 发布环境待核验 | Windows 无发布者签名，部分机器可能在窗口出现前拦截。当前本机启动不能代表所有安全策略 | 用保持默认安全设置的干净环境测试最终 ZIP、首次启动和打开本机 PDF。记录结论，不以关闭安全保护作为安装步骤 |
| P1 | 本轮已修复 | 调整后子窗脱离、文字被压没、焦点文字叠印、窗口遮挡选区、变更视口后仍用旧高度 | 复跑下方窗口检查，检查窄屏、长回答、手写笔记和鼠标与键盘两种调整方式 |
| P1 | 本轮已修复 | 小窗口工具栏显示不完整，打开文件的成功通知挡住提问区 | 在窄窗确认文件名、返回、翻译、阅读设置与发送入口可达，检查长译文和从右往左的界面 |
| P1 | 本轮已修复 | Wiki 固定显示两条资料时预留大量空白，挡住生成草稿 | 检查按钮中心命中和鼠标实际点击。默认按内容收放，拖动保留自适应，手动改尺寸后重开沿用设置 |
| P1 | 需继续验收 | 极小视口下工具栏、多个子窗和 Wiki 参考框可能争用空间 | 在 125% 和 150% 系统缩放、双屏切换和长译文下实机复测。正文可滚动，关闭、停止、保存与取消可操作 |
| P2 | 保持观察 | 资料入口仍分散，聊天与 Wiki 使用相似的选择树但任务不同 | 用同一批材料对照两处的勾选、确认和实际请求。先记录多余的返回、重选和丢失状态，再决定是否改入口 |

## 改动后的最短验收路径

在 `outputs/client` 使用锁定依赖执行 `pnpm test`、`pnpm build`。在 `native` 执行 `cargo test --release --locked`。按[原生构建说明](../native/README.md)生成安装包，使用独立配置和虚构 PDF 在实际客户端验证以下操作。

1. **首次进入**　分别用小窗和常规窗口打开 PDF。在页面右下角划选，优先让开原文。短译文与新批注按需占位，长译文内部滚动。旧尺寸偏好不能污染新窗口。
2. **连续阅读**　输入未发出的问题，调整宽度、字号和视口。问题保留，发送可达。模拟持续输出，检查自动长高、上翻停跟、恢复跟随和手动调高。重开长回答后再开新问题，核对两者独立。
3. **多级操作**　为手写笔记加追问并划选创建子窗。鼠标、方向键分别改宽高，移动父窗。空间充足时父子位移一致。窄窗时标题、正文和操作均可到达。大字号下验证公式、选区、焦点和回到原文。
4. **聊天与整理**　在同一棵批注树中分别选一项和整支，折叠、搜索再确认。对照勾选内容和本机模拟服务收到的请求。进入 Wiki 后取消一项，返回阅读器再带入资料，检查正文、草稿、引用来源和勾选。关闭重开参考框不能清空材料。
5. **保存与恢复**　保存条目并从引用回到原文。重启并向空白配置恢复完整备份，核对原件、锚点、星标、历史和引用。区分模拟服务、真实模型与未测环境。

<details>
<summary>历史清单 · 原阅读器的版本计划与完成记录</summary>

这里的旧勾选项只记录当时的进度。现行优先级见上表。

审查基准为客户端 0.1.6；截至 0.1.16 已完成项用勾选标记，其余仍为待办。优先处理长期保存、恢复和操作可控性，再补齐论文阅读流程。

## 优先处理

- [x] 01 共用不可变上下文快照，避免每条询问批注重复保存整篇资料。
- [x] 02 按对话、消息和批注增量保存，合并过期的保存任务。
- [x] 03 创建前统一检查保存上限，避免进入无法保存或备份的状态。
- [x] 04 正常退出确认写入完成，异常退出提供最近检查点恢复。
- [x] 05 为本地读取失败增加恢复入口和可恢复错误页面。
- [x] 06 自动轮换备份、文件内容校验和恢复验证。
- [x] 07 增加独立的批注停止按钮，保留 × 只收起窗口的行为。
- [ ] 08 开放请求时限和输出长度设置，区分首字等待与输出中断。
- [ ] 09 将所选资料始终留在引用数据区域，统一资料与系统规则的边界。
- [x] 10 保留兼容版本号，并增加构建号、构建时间与可追溯更新记录。

## 阅读与资料管理

- [x] 11 默认连续滚动阅读，旧版偏好一次迁移；保留可记忆的单页选择和阅读位置。
- [x] 12a PDF 内嵌文档目录与章节跳转。
- [ ] 12b 页面缩略图与书签。
- [x] 13 当前文档全文搜索、结果页码、原文标记与跳转。
- [x] 14 按需打开批注总览，按页码、类型和内容筛选并返回原句。
- [ ] 15 AI 回答附带可点击的原文文件、页码和引用片段。
- [ ] 16 提取文字预览，以及双栏、断词、上下标和公式的阅读顺序检查。
- [x] 17 对支持图片的模型提供主动发送 PDF 选中区域的入口，支持圈画和紧凑图片批注；整页可通过选区覆盖，不自动上传页面。
- [ ] 18 OCR 及识别结果提示，作为扫描资料扩展。
- [ ] 19 文档导入进度、取消，以及先阅读后后台提取的方案。
- [ ] 20 大图、长论文、密集公式下的性能测量和针对性优化。

## 日常使用与工程管理

- [ ] 21 独立文献库和文件去重，保持不同对话的批注关联。
- [ ] 22 单独移除附件与空间占用查看；0.1.8 已完成回收站单条永久删除、清空和关联文件清理。
- [ ] 23 主动连接测试，区分已配置、验证成功与连接失败。
- [ ] 24 模型来源、耗时、用量记录，以及按配置估算费用。
- [x] 25 按用户选择默认“小文件全文、大文件按需引用”，完整保留有效主对话，展示发送范围并固定失败请求资料。
- [ ] 26 可阅读的 Markdown、Word 或 PDF 笔记导出，以及标准 PDF 批注导出方案。
- [ ] 27 按对话持久化主问题草稿，增加重命名、查找、置顶和归档。
- [ ] 28 可调聊天字号、界面字号、批注框尺寸和展开阅读。
- [ ] 29 固定真实文档类型的自动交互回归、压力测试和服务商兼容记录。
- [ ] 30 完善模块接口、版本管理和统一的持续检查与发布流程。

## 审查证据摘要

- 合成资料包含 100 万字符，附带 10 条完整上下文询问后，文字记录约从 1 MB 增至 11 MB。
- 0.1.9 的相同规模合成测试：旧格式 11,011,174 字节，紧凑文字记录 2,014,113 字节，减少 81.71%；30 次流式更新每次最多提交 3 条记录、2,432 字节。这是序列化元数据的对比，不代表实际磁盘占用或真实阅读器速度。可在客户端目录运行 `pnpm benchmark:storage` 复测。
- 0.1.6 审查时创建逻辑可以产生第 1001 条对话；0.1.7 已在改变界面或写入附件之前拒绝超限操作。
- 退出保存、复杂页面性能等项目属于需要加固或继续测量的设计风险，未据此宣称发生了真实个人数据损失。

## 0.1.12 已落实 / Completed in 0.1.12

- [x] 批注高亮颜色可选择预设或自定义，并随批注保存。 / Preset and custom highlight colors saved with annotations.
- [x] 应用内中文 / English 切换并记忆。 / Remembered in-app Chinese/English selection.
- [x] 新名称、双语介绍、GPT 实现署名与衍生项目说明。 / New name, bilingual introductions, GPT implementation credit and derivative guidance.

Next priorities remain request controls, clearer source references, extraction quality, thumbnails/bookmarks and optional OCR and deeper image workflows. These are plans rather than released capabilities. Existing completed items above record earlier storage, recovery and reading improvements.

## 0.1.16 已落实 / Completed in 0.1.16

- [x] 独立 API / 提示词 / 快捷键划词翻译，Alt+1 默认，临时结果可转普通笔记。 / Independent selection translation; Alt+1 by default, temporary results can become plain notes.
- [x] PDF 原生引用、图号链接、页内定位和返回，保留正常拖选。 / Embedded PDF reference/figure links with within-page positions and return navigation.
- [x] 深色背景下彩色字边缘去除白色残影。 / Remove white mattes around colored text on dark paper.

## 0.1.26 已落实 / Completed in 0.1.26

- [x] PDF 图片框选、默认画圈和可选画笔、紧凑问答面板。 / PDF image selection, circles by default, optional pen and compact Q&A.
- [x] 三种图片协议、共享连接独立选择与明确的错误提示。 / Three image protocols, independent shared-connection selection and clear error handling.
- [x] 矢量持久化、图片按需重建和有界临时缓存。 / Vector persistence, on-demand image regeneration and bounded transient caching.

## v0.1.39 电子书 / Ebooks

- [x] EPUB、MOBI、AZW3（KF8）无 DRM 文件，复用本地文件入口和共享附件。
- [x] 单章滚动、目录、搜索、链接和脚注返回，字号/行距/宽度与配色。
- [x] 原文笔记、AI 批注问答、引用到聊天、独立划词翻译、进度和备份。
- [x] 固定解析模块、有限解压及图像预算，切章和关闭时释放资源；旧 PDF 回归。
- [ ] 电子书原生图像提问、更多固定版式/复杂出版样式的适配。

DRM-free EPUB/MOBI/AZW3, chapter reading and navigation, typography/colors, source notes/Q&A, chat references, translation, persistence and bounded resources are implemented. Native ebook image Q&A and broader complex/fixed-layout compatibility remain future work.

</details>

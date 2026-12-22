# 源码提交范围

此仓库用于项目版本管理。只提交经过检查的源代码和项目文档。

## 允许提交

- 客户端、服务、桌面入口和构建脚本。
- 依赖清单与锁文件、编译配置和通用启动脚本。
- 单元测试与测试代码内明确的虚构数据。
- 产品的 AI4U 图标与启动品牌资源。
- 首页经过审阅的客户端截图与动图仅限 `docs/images/` 白名单中的 PNG 和 GIF。录制使用独立演示环境、虚构 PDF 或明确注明出处的公版文学短摘。问答、听写和手柄均可用模拟输入演示，需如实标注。逐图审阅并记录 SHA-256。个人资料、实际会话、模型配置和原始书籍文件不得公开。
- 项目总纲、待办、使用说明及发布说明。
- 项目原创内容的 [MITNC-1.0 许可证](../LICENSE)、第三方组件说明、隐私说明与公开检查范围。保留第三方原有版权和许可声明。
- 密钥字段为空的 `.env.example` 模板。

## 保留在本机

- 实际聊天、批注、个人文档和文件提取内容。
- API 密钥、真实环境配置和个人模型配置，包括加密后的凭证文件。
- 浏览器及桌面用户数据、数据库、阅读偏好和阅读位置。
- 运行日志、诊断输出、聊天备份、论文和个人阅读截图。
- 安装依赖、构建产物、EXE、ZIP 和临时工作目录。

通过审查的 Windows ZIP、macOS 应用 ZIP、Linux 安装包及其校验文件可作为 GitHub Release 附件公开分发。安装包不进入 Git 文件历史，不得夹带运行后生成的用户数据。跨平台构建使用经过哈希核验的公开应用代码，在独立空白配置中验证。Rust 版在各平台使用锁定的依赖和系统 WebView 原生构建。

桌面个人数据位于应用自己的用户数据目录，和源码分开。上传工具不读取该目录。

## 提交检查

1. 根目录 `.gitignore` 只开放已知源码和文档位置。
2. `node tools/source-audit.mjs` 从明确的文件范围生成清单，检查路径、扩展名和内容。
3. 检查真实密钥特征、非空凭证字面量、私有文件路径和意外的个人数据文件。
4. 测试中的虚构凭证只用于验证协议与脱敏，不是可用密钥。
5. 发布时对照允许清单检查整个远端文件树及文件哈希，确认无额外文件。

忽略规则只控制文件范围，不能代替内容检查。后续新增源码文件也需执行同样的检查。

公开前逐图查看，动图需覆盖所有画面。内容变更后重新审阅并更新白名单哈希。检查程序核对格式、尺寸、数据块和审阅哈希。GIF 只允许画面与播放控制块，拒绝文本、注释、EXIF、其他应用元数据和尾随数据。原始演示文档、运行资料、未采用的截图、制作草稿和检查日志留在本机 `work/`。格式和哈希检查不能替代人工审阅。

## English summary

Publish only reviewed source, tests, manifests, generic branding and documentation. Exclude personal conversations, API keys/configuration, runtime databases, logs, backups, PDFs and personal reading screenshots. Use the explicit source-audit manifest and review changes before publication. Never package an existing personal profile. The collaboration repository is [Eatastar/AI4Understanding](https://github.com/Eatastar/AI4Understanding). Preserve the [MITNC-1.0 license](../LICENSE) and third-party notices, document GPT implementation credits accurately, and request upstream links from derivatives without adding license restrictions.

Only individually reviewed PNG screenshots and GIF recordings in the `docs/images/` allowlist may be published. Use an isolated profile with fictional documents or a short, credited public-domain excerpt. Disclose simulated replies, speech or controller input. Review every frame and pin the SHA-256 of each approved image. Repeat for any changes. The audit verifies the format, dimensions, permitted blocks and hash. GIFs may contain only image and playback data. Keep source documents, profiles, unused captures and logs in local `work/`. Never include personal material or model credentials.

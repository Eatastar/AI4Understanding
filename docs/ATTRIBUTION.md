# 贡献与来源说明 / Attribution and adaptation

项目名称 / Project: **AI4Understanding (AI4U)**（曾用名 AI-Embedded Paper PDF Reader 和 learn something）。

上游仓库 / Upstream: https://github.com/Eatastar/AI-Embedded-Paper-PDF-Reader

## 实现分工 / Implementation credits

本项目的原创应用代码全部由 **GPT 通过 Codex** 实现。人类发起者提出产品想法、描述使用需求，并负责功能选择、取舍和验收反馈。

All original application code was implemented by **GPT through Codex**. The human initiator proposed the product ideas, described requirements, selected features and trade-offs, and provided acceptance feedback.

第三方组件保留各自作者的版权、署名和许可证。GPT 实现声明只针对本项目原创应用代码，不包括第三方代码，也不表示每行代码均经过独立人工审计。见 [THIRD_PARTY](THIRD_PARTY.md)。

Third-party components retain their own authorship, copyright and licenses. The GPT implementation statement covers only original application code, not third-party code, and does not claim an independent human audit of every line. See [THIRD_PARTY](THIRD_PARTY.md).

## 提交共同作者 / Commit co-author

由 Codex 参与并创建的新提交保留项目所有者的常规作者身份，并在提交说明末尾加入以下共同作者条目一次。仓库的 `AGENTS.md` 记录了这一约定。已发布提交、标签和发行附件保持原样。

New commits that Codex contributes to and creates retain the repository owner's normal author identity and include the following co-author trailer once. The repository's `AGENTS.md` records this convention. Published commits, tags and release assets remain unchanged.

```text
Co-authored-by: Codex <noreply@openai.com>
```

署名格式参考 [Codex 的公开实现](https://github.com/openai/codex/blob/main/codex-rs/ext/git-attribution/src/world_state.rs)和 [GitHub 的共同作者说明](https://docs.github.com/en/pull-requests/how-tos/commit-changes/creating-a-commit-with-multiple-authors)。这会记录 AI 工具的参与，GitHub 头像和贡献统计取决于 GitHub 的账号关联规则。

The format follows [Codex's public implementation](https://github.com/openai/codex/blob/main/codex-rs/ext/git-attribution/src/world_state.rs) and [GitHub's co-author documentation](https://docs.github.com/en/pull-requests/how-tos/commit-changes/creating-a-commit-with-multiple-authors). It records the AI tool's contribution. GitHub avatars and contribution statistics depend on GitHub's account association rules.

## 下载与改造 / Download and adapt

请按 [MITNC-1.0](../LICENSE) 的条款使用、修改和分发本项目。第 2 条列明的主体不获授权。欢迎 fork，或用 AI agent / vibe coding 改造成适合自己研究、学习和阅读习惯的版本。使用自己的 API 配置，不要发布个人聊天、密钥、论文或备份。

The [MITNC-1.0 license](../LICENSE) grants permission to use, modify and distribute the project subject to its terms. It excludes the parties defined in Section 2. Fork it or use an AI agent and vibe coding to adapt it to your research, study and reading habits. Use your own API settings and keep personal conversations, keys, papers and backups out of releases.

发布衍生版时，请在 README 或发布说明附上项目名称和上游链接。上游链接是自愿的。再分发时须按许可证第 1 条保留版权声明、许可声明和第 2 条，并使第 2 条的限制继续适用于衍生作品。

When publishing a derivative, please include this project's name and upstream link in your README or release notes. The upstream link is optional. As required by Section 1, retain the copyright and permission notices and Section 2 when redistributing the work. Derivative works must remain subject to Section 2.

可直接使用 / Suggested credit:

> 本项目基于 [AI-Embedded Paper PDF Reader](https://github.com/Eatastar/AI-Embedded-Paper-PDF-Reader) 修改。
>
> This project is based on [AI-Embedded Paper PDF Reader](https://github.com/Eatastar/AI-Embedded-Paper-PDF-Reader).

GitHub 通常通过 fork 关系或仓库链接标注项目来源。需要通知维护者时，可在相关 Issue、PR 或 Discussion 中 `@Eatastar`；不要求为了署名额外发送消息。

On GitHub, a fork relationship or repository link identifies the upstream project. To notify the maintainer, mention `@Eatastar` in a relevant issue, pull request or discussion. No extra message is required for attribution.

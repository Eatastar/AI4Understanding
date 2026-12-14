<h1 align="center">
  <img src="./outputs/client/public/assets/ai4u-logo.svg" alt="AI4U" width="52" height="52" align="middle">
  AI for Understanding
</h1>

<p align="center">
  在原文旁提问，选中回答里的一句话继续追问。把想明白的内容写进自己的 Wiki。<br>
  Ask about a passage. Select a sentence in the reply to dig deeper. Write what you learn in your own wiki.
</p>

<div align="center">

**下载试用版 / Download the preview**

| 版本 / Version | Windows · ZIP | macOS · ZIP | Linux · DEB |
| :--- | :---: | :---: | :---: |
| [Rust 0.2.11][rust-release] | [x64][rust-windows-zip] | [Apple silicon][rust-mac-arm64] · [Intel][rust-mac-x64] | [x64][rust-linux-x64] · [ARM64][rust-linux-arm64] |
| [Electron .99][release] | [x64][windows-zip] | [Apple silicon][mac-arm64] · [Intel][mac-x64] | [x64][linux-x64] · [ARM64][linux-arm64] |

**Rust 版下载包仅 4.43–7.06 MB**，比同平台的 Electron 版小约 **95%**。<br>
**The Rust download is just 4.43–7.06 MB**, about **95% smaller** than the Electron download for the same platform.

</div>

**Apple 芯片版**　0.2.11 已交叉编译并校验，尚未在 Apple 芯片上实测启动。[查看验证范围][rust-release]。

**Apple silicon**　Version 0.2.11 has been cross-compiled and checked, but hasn’t been launched on Apple silicon. [See test coverage][rust-release].

Rust 试用版支持 **Windows x64**、**macOS 15 及以上**和 **Ubuntu 26.04 LTS**。Ubuntu 24.04 请选 .99。Rust 和 Electron 各自使用独立资料库。首次切换前请导出完整备份，并在新版重新配置模型连接。

The Rust preview runs on **Windows x64**, **macOS 15 or later** and **Ubuntu 26.04 LTS**. Use .99 for Ubuntu 24.04. Rust and Electron keep separate libraries. Before switching editions, export a full backup. Set up your model connection again in the new edition.

<details>
<summary>安装与启动 / Installation and launch</summary>

**Windows**　右键点击 ZIP，选择「全部解压」。打开解压后的文件夹，Rust 版双击 **`AI4U-Native.exe`**，Electron .99 双击 **`AI4Understanding.exe`**。请保留同目录中的所有文件。Rust 试用版未签名，需要 Microsoft Edge WebView2 运行时。

**Windows**　Right-click the ZIP and choose **Extract All**. In the extracted folder, double-click **`AI4U-Native.exe`** for Rust or **`AI4Understanding.exe`** for Electron .99. Keep the extracted files together. The Rust preview is unsigned and requires Microsoft Edge WebView2 Runtime.

**macOS**　在苹果菜单的「关于本机」查看芯片型号。Apple 芯片选 arm64 ZIP，Intel 芯片选 x64 ZIP。解压后，将 `AI4Understanding.app` 拖入「应用程序」，再双击打开。如需保留旧版，请放在不同文件夹。本试用版未经 Apple 公证。

**macOS**　Check **Apple menu → About This Mac**. Choose the arm64 ZIP for Apple silicon or the x64 ZIP for Intel. Unzip it, drag `AI4Understanding.app` into **Applications**, then double-click it. To keep both versions, use separate folders. This preview has not been notarized by Apple.

**Linux**　在 Ubuntu 上用软件安装程序打开对应架构的 DEB。安装完成后，从应用菜单启动 **AI4Understanding (Rust)** 或 **AI4Understanding**。可用 `dpkg --print-architecture` 查看架构，`amd64` 对应 x64。

**Linux**　Open the DEB in Ubuntu’s software installer, then launch **AI4Understanding (Rust)** or **AI4Understanding** from the applications menu. Check your architecture with `dpkg --print-architecture` and choose x64 if the result is `amd64`.

首次打开可试用本地演示，或在工作台的模型菜单选择「配置 API」。发布说明与 SHA-256 校验文件见 [Rust 0.2.11][rust-release] 和 [Electron .99][release]。

Try the local demo or choose **Configure API** from the model menu on the workbench. Release notes and SHA-256 checksums are available for [Rust 0.2.11][rust-release] and [Electron .99][release].

</details>

<details>
<summary>macOS 首次打开受阻（未经 Apple 公证）/ First launch on macOS (not notarized)</summary>

**首次打开受阻时**　如果 macOS 提示无法验证开发者或无法检查应用是否含有恶意软件，先关闭提示。确认 ZIP 来自本项目的 GitHub Release 后，打开 **苹果菜单 → 系统设置 → 隐私与安全性**，向下滚动到「安全性」，找到 AI4Understanding，点 **「仍要打开」**，再点「打开」确认。如果系统提示应用已损坏或会损坏电脑，请停止打开。[Apple 的安全说明](https://support.apple.com/zh-cn/102445)

**If macOS blocks the first launch**　If macOS says it can’t verify the developer or check the app for malware, dismiss the alert. Once you’ve confirmed the ZIP came from this project’s GitHub release, go to **Apple menu → System Settings → Privacy & Security**. Scroll down to **Security**, find AI4Understanding, click **Open Anyway**, then click **Open** to confirm. If macOS says the app is damaged or will harm your computer, don’t open it. [Apple’s safety guidance](https://support.apple.com/en-us/102445)

</details>

## 目前可以做什么 / What you can try

**Rust 0.2.11**　将 PDF 批注导出为 Markdown，可附带原始 PDF、AI 回答和圈画后的截图。也可以只复制选中的文字给外部 AI，再将回答导入个人 Wiki。

**Rust 0.2.11**　Export PDF annotations as Markdown with optional copies of the original PDF, AI answers and marked-up screenshots. You can also copy selected text into another AI tool and import its reply into your wiki.

![在原文旁提问并继续追问 / Asking follow-up questions beside the selected passage](docs/images/ai4u-reader99-en.png)

### 阅读 / Read

打开本地 PDF 或电子书，在原文旁提问、翻译和批注。对回答继续追问，或标记重点，方便之后回看。

Open a local PDF or ebook to ask questions, translate passages and add notes beside the text. Follow up on answers and star important exchanges for later.

### 个人 Wiki / Personal wiki

将原文、回答和批注带入 Wiki，在悬浮参考框中选择资料，与 AI 一起整理并编辑自己的理解。条目支持公式和知识链接，也可以通过来源返回原文。

Bring passages, answers and annotations into the wiki. Select materials in the floating reference panel, work with AI on your notes, and edit them in your own words. Entries support equations and links to other knowledge, and source links take you back to the text.

![在 Wiki 中对照参考资料编辑公式和笔记 / Editing equations and notes alongside references in the wiki](docs/images/ai4u-wiki99-en.png)

### 聊天 / Chat

自由讨论知识，引用选中的批注或回答继续追问。

Discuss ideas freely, or bring selected annotations and answers into a conversation for further questions.

![在工作台提出关于纸桥的问题 / Asking a question about a paper bridge in the workbench](docs/images/ai4u-workbench99-en.png)

当前试用版与原版 AI 阅读器功能相近，许多交互细节仍较粗糙。以下截图来自 .99 的英文界面，使用虚构的纸桥实验和示例问答。

This early preview is close to the original AI reader in scope, and many interactions still need polish. The screenshots show the English interface in .99 with a fictional paper bridge experiment and sample questions and answers.

## 为什么做这款软件 / Why this project exists

AI4Understanding 是基于「AI 嵌入式论文 PDF 阅读器」开发的开源项目，希望把个人精读和知识整理的体验做到商用水准。

AI4Understanding is an open-source project built on AI-Embedded Paper PDF Reader. Our goal is a tool for close reading and personal knowledge management that meets commercial standards.

如今ai的发展让我们的文献阅读越来越便捷，但是有时候，我们总还是想要慢下来，为了我们的好奇心和求知欲，为了我们的品味与审美，来认真阅读、学习一些东西。我想个人对知识的理解是我们作为人类而言最宝贵的体验与财富，我们总是会被自然本质的魅力所吸引，而不住地想去理解它，这款产品就是以此为目标诞生的。

AI has made reading research papers easier. Sometimes, though, we want to slow down and let curiosity, a love of learning, and our own sense of beauty guide what we study. To me, coming to understand something for ourselves is one of the most precious experiences we can have as human beings. That understanding is something we get to keep. The beauty of the natural world keeps drawing us in and makes us want to know how it works. That impulse is why I built this tool.

但目前市面上似乎没有好用的，能够加速个人的学习与理解的产品。开发者自己轻度试用了目前市面上类似的产品，包括llm-for-zetore, atlaswork等，也粗略了解了阿里达摩院，heptabase等产品，发现它们在整理文献、知识的方面有着很强大的功能，但是在个人精读方面的使用体验仍然不算丝滑，尤其是当前很多软件喜欢把ai聊天框简单放在右侧栏，就个人体验来说用起来有点别扭，并且仍然需要面临在长对话中反复翻找的困境。

I’ve struggled to find software that really helps me learn and make sense of things more quickly on my own. I briefly tried LLM for Zotero and AtlasWork, and took a quick look at Heptabase and related work from Alibaba’s DAMO Academy. These tools are powerful for organizing papers and notes. When I sit down to read a paper closely, the AI chat that so many apps put in a right-hand sidebar feels awkward to use, and finding an earlier answer still means scrolling back through a long conversation.

顺便吐槽一句，GPT-6.2 真难用。

And for the record, GPT-6.2 is a real pain to use.

---

[更新与数据保留 / Updates and your data](docs/UPDATING.md) · [隐私说明 / Privacy](docs/PRIVACY.md) · [发布记录 / Releases](https://github.com/Eatastar/AI4Understanding/releases) · [MIT License](LICENSE)

[windows-zip]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.1.46-preview.99/AI4Understanding-0.1.46-preview.99-Windows-x64.zip
[mac-arm64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.1.46-preview.99/AI4Understanding-0.1.46-preview.99-macOS-arm64.zip
[mac-x64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.1.46-preview.99/AI4Understanding-0.1.46-preview.99-macOS-x64.zip
[linux-x64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.1.46-preview.99/AI4Understanding-0.1.46-preview.99-Linux-x64.deb
[linux-arm64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.1.46-preview.99/AI4Understanding-0.1.46-preview.99-Linux-arm64.deb
[release]: https://github.com/Eatastar/AI4Understanding/releases/tag/v0.1.46-preview.99
[rust-release]: https://github.com/Eatastar/AI4Understanding/releases/tag/v0.2.11
[rust-windows-zip]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.11/AI4Understanding-0.2.11-Windows-x64.zip
[rust-mac-arm64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.11/AI4Understanding-0.2.11-macOS-arm64.zip
[rust-mac-x64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.11/AI4Understanding-0.2.11-macOS-x64.zip
[rust-linux-arm64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.11/AI4Understanding-0.2.11-Linux-arm64.deb
[rust-linux-x64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.11/AI4Understanding-0.2.11-Linux-x64.deb

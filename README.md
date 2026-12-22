<h1 align="center">
  <img src="./outputs/client/public/assets/ai4u-logo.svg" alt="AI4U" width="52" height="52" align="middle">
  AI for Understanding
</h1>

<p align="center">
  读到困惑的地方，就在原文旁提问。想明白了，写进自己的 Wiki。<br>
  Ask a question right where you’re reading. When it clicks, write it down in your own wiki.
</p>

<div align="center">

**[下载 Rust 试用版 0.2.22 / Download the Rust preview][rust-release]**

| Windows · ZIP | macOS 15+ · ZIP | Ubuntu 24.04 / 26.04 LTS · DEB |
| :---: | :---: | :---: |
| [x64][rust-windows-zip] | [Apple silicon][rust-mac-arm64] · [Intel][rust-mac-x64] | [x64 / amd64][rust-linux-x64] · [ARM64][rust-linux-arm64] |

**下载包仅 4.46–6.27 MB**，阅读器使用系统的网页渲染引擎。<br>
**Downloads are 4.46–6.27 MB.** The reader uses your system’s web engine.

</div>

首次切换到 Rust 版前，请先导出完整备份。详见[升级与资料迁移](docs/UPDATING.md)。

If you’re switching to Rust for the first time, export a full backup first. See [Updating and moving your library](docs/UPDATING.md).

<details>
<summary>安装与启动 / Installation and launch</summary>

**Windows**　右键点击 ZIP，选择「全部解压」，打开解压后的文件夹，双击 **`AI4U-Native.exe`**。请保留同目录中的所有文件。试用版未签名，需要 Microsoft Edge WebView2 运行时。

**Windows**　Right-click the ZIP and choose **Extract All**. Open the extracted folder and double-click **`AI4U-Native.exe`**. Keep the files together. This preview is unsigned and requires the Microsoft Edge WebView2 Runtime.

**macOS**　在苹果菜单的「关于本机」查看芯片型号。Apple 芯片选 arm64 ZIP，Intel 芯片选 x64 ZIP。解压后，将 `AI4Understanding.app` 拖入「应用程序」，再双击打开。如需保留旧版，请放在不同文件夹。本试用版未经 Apple 公证。

**macOS**　Check **Apple menu → About This Mac**. Choose the arm64 ZIP for Apple silicon or the x64 ZIP for Intel. Unzip it, drag `AI4Understanding.app` into **Applications**, then double-click it. To keep both versions, use separate folders. This preview has not been notarized by Apple.

**Ubuntu**　24.04 和 26.04 LTS 共用安装包。可用 `dpkg --print-architecture` 查看架构，`amd64` 选 x64，`arm64` 选 ARM64。先安装系统更新，再用「应用中心」打开 DEB。安装后从应用菜单启动 **AI4Understanding (Rust)**。

**Ubuntu**　The same packages work on 24.04 and 26.04 LTS. Run `dpkg --print-architecture` to check your system. Choose x64 for `amd64` or ARM64 for `arm64`. Install system updates, open the DEB in App Center, then launch **AI4Understanding (Rust)** from the applications menu.

首次打开可试用本地演示，或在工作台的模型菜单选择「配置 API」。[查看更新说明和 SHA-256 校验文件][rust-release]。

Try the local demo or choose **Configure API** from the model menu on the workbench. [View release notes and SHA-256 checksums][rust-release].

</details>

<details>
<summary>macOS 首次打开受阻（未经 Apple 公证）/ First launch on macOS (not notarized)</summary>

**首次打开受阻时**　如果 macOS 提示无法验证开发者或无法检查应用是否含有恶意软件，先关闭提示。确认 ZIP 来自本项目的 GitHub Release 后，打开 **苹果菜单 → 系统设置 → 隐私与安全性**，向下滚动到「安全性」，找到 AI4Understanding，点 **「仍要打开」**，再点「打开」确认。如果系统提示应用已损坏或会损坏电脑，请停止打开。[Apple 的安全说明](https://support.apple.com/zh-cn/102445)

**If macOS blocks the first launch**　If macOS says it can’t verify the developer or check the app for malware, dismiss the alert. Once you’ve confirmed the ZIP came from this project’s GitHub release, go to **Apple menu → System Settings → Privacy & Security**. Scroll down to **Security**, find AI4Understanding, click **Open Anyway**, then click **Open** to confirm. If macOS says the app is damaged or will harm your computer, don’t open it. [Apple’s safety guidance](https://support.apple.com/en-us/102445)

</details>

## 目前可以做什么 / What you can try

### 粘贴精读 / Paste to read

复制 ChatGPT、Claude、Gemini 等 AI 的回答，在工作台点「粘贴精读」。AI4U 会把它排成一篇带公式、表格和代码的文章，放进独立项目。哪一步推导没看懂，就选中那一步追问。粘贴本身不调用模型。

Copy an answer from ChatGPT, Claude, Gemini or another AI tool and choose **Paste to read** on the home screen. It opens in its own project with equations, tables and code formatted for reading. Select a step in a derivation to ask how it works. Pasting alone makes no model request.

### 从原文追问 / Ask in the margins

在 PDF 或电子书里划选一段话，翻译、写批注，或直接问 AI。想接着聊，就在下方追问。只对回答里的一句话有疑问？选中它，打开二级批注，原来的讨论还在旁边。

Select a passage in a PDF or ebook to translate it, write a note or ask AI. Ask a follow-up in the same thread, or select a phrase in the answer to open a second annotation alongside it.

![Ask about a graph, follow up, then select “through the origin” to open a second-level annotation](docs/images/read-and-ask-en.gif)

### 边读边聊 / Read and chat side by side

想从一句话聊到整本书？按 Y + LB，把聊天和文档并排打开。也可以从工作台自由提问，把选中的原文或批注带进对话。Windows 上点麦克风就能说出问题，核对文字后再发送。

Ready to go beyond one sentence? Press Y + LB to open a chat alongside the book. You can also start a conversation from the workbench and bring in selected passages or notes. On Windows, click the microphone to dictate a question, then review the text before sending.

![Open a side-by-side chat and discuss the morning light in Swann’s Way](docs/images/split-view-en.gif)

### 整理到个人 Wiki / Build your personal wiki

勾选批注和追问，带着出处进入 Wiki。可以自己写，也可以请 AI 起草，审阅后再插入。公式可编辑，来源能带你回到原文。

Choose notes and follow-ups to bring into your wiki with their sources. Write in your own words or review an AI draft before inserting it. Equations stay editable, and source links take you back to the passage.

![Take two related notes into the wiki, review the draft and save an entry with an equation and sources](docs/images/wiki-from-notes-en.gif)

也可以导出 Markdown 批注，按需附带 PDF、AI 回答和圈画截图，或把选中的文字复制到其他 AI 工具，再把回答导入 Wiki。

Export annotations as Markdown with an optional PDF, AI replies and marked-up screenshots. Or copy selected text to another AI tool and import the reply into your wiki.

### 坐到沙发里读书 / Read from the couch

把双手从键盘和鼠标上解放出来吧！把正在读的书投到更大的屏幕上，往沙发里一靠，或者站起来走两步。遇到一句让你好奇的话，拿起手柄，划出来，问一问。离开书桌，你可能会发现一个新的阅读世界。

Give your hands a break from the keyboard and mouse. Put your book on a bigger screen, settle into the couch, or get up and stretch your legs. When a line catches your eye, pick up a controller, select it and ask away. You might discover a whole new way to read.

**用手柄选一句话。** 右摇杆上下滚动时光标会隐去。遇到长公式、代码或表格，把光标移上去，左右推右摇杆就能横向查看。动一下左摇杆，光标就回来了。在一句话的首尾各按一次 A 选中它。Windows 上按 X 开始听写，再按一次结束，核对文字后按 A 提问。

**Select a passage with a controller.** Scroll vertically with the right stick to hide the pointer. Move the left stick to bring it back. To pan across a wide equation, code block or table, point to it and move the right stick sideways. Press A at each end of the passage to select it. On Windows, press X to start and stop dictation. Check the text, then press A to ask.

![Select a phrase in Swann’s Way, dictate a question and send it with a controller](docs/images/controller-select-en.gif)

**随时回看原文。** 追问时想对照刚才那句话？按住左摇杆（L3），批注框会暂时让开。松手后，回答回到刚才读到的位置。

**Peek at the passage.** Hold the left stick down (L3) to hide the notes and see the highlighted text. Release it to pick up exactly where you left off in the answer.

![Ask a follow-up, hold L3 to reveal the passage and release to restore the note](docs/images/controller-peek-en.gif)

<details>
<summary><strong>Xbox · PlayStation · Nintendo Switch</strong>　常用按键 / Controller shortcuts</summary>

动图采用 Xbox 键位。其他手柄按相同的物理位置操作。在正文按菜单键、Options 或 + 打开「手柄操作」，也可以从工作台菜单进入。

The demos use Xbox labels. On other controllers, use the same physical positions. Press Menu, Options or + while reading to open the controller guide, or find it in the workbench menu.

| 操作 / Action | Xbox | PlayStation | Switch |
| :--- | :---: | :---: | :---: |
| 移动光标 / Move pointer | LS | LS | LS |
| 滚动原文或回答 / Scroll text or answer | RS | RS | RS |
| 选字、打开高亮或发送 / Select, open a note or send | A | ✕ | B |
| 取消或返回 / Cancel or go back | B | ○ | A |
| 听写 / Dictate (Windows) | X | □ | Y |
| 翻页或切换章节 / Turn page or change chapter | LB / RB | L1 / R1 | L / R |
| 翻译 / Translate | LT | L2 | ZL |
| 截图批注 / Clip and annotate | RT | R2 | ZR |
| 按住查看原文 / Hold to peek | L3 | L3 | L3 |
| 正文自动滚动 / Toggle auto-scroll in the text | R3 | R3 | R3 |
| 文档与聊天并排 / Side-by-side chat | Y + LB | △ + L1 | X + L |
| 回工作台 / Back to workbench | Y + RB | △ + R1 | X + R |

系统文件选择器需要键鼠操作。Windows 默认本机听写。点「翻译」旁的声波图标，可以单独选择 DeepSeek 官方连接，或支持 `/audio/transcriptions` 的语音服务及识别模型。在线听写会把录音发给所选服务，可能产生费用。[隐私说明](docs/PRIVACY.md)

Use a mouse or keyboard in the system file picker. Windows dictation runs locally by default. Click the waveform next to **Translate** to choose the official DeepSeek API or a transcription model from a service that supports `/audio/transcriptions`. Online dictation sends audio to the selected service and may incur charges. [Privacy details](docs/PRIVACY.md)

</details>

<details>
<summary>演示资料与试用说明 / About these demos</summary>

本项目仍处于试用阶段，许多交互细节有待打磨。批注动图录自 Windows 0.2.19，其他动图录自 0.2.18，均使用英文界面。纸桥实验为虚构示例，电子书选自普鲁斯特《追忆似水年华》第一卷卷末描写布洛涅树林的段落，由 C. K. Scott Moncrieff 英译。手柄输入、听写和 AI 回答均为模拟，按键提示为演示叠加。

This is a preview, and some interactions still need polish. We recorded the annotation demo on Windows 0.2.19 and the other demos on 0.2.18. The demos use the English interface, a fictional paper bridge experiment and a passage about the Bois de Boulogne near the end of Marcel Proust’s [*Swann’s Way*](https://www.gutenberg.org/files/7178/7178-h/7178-h.htm), translated by C. K. Scott Moncrieff. Controller input, speech recognition and AI responses are simulated. Button labels are overlays for the demos.

</details>

## 为什么做这款软件 / Why this project exists

AI4Understanding 是基于「AI 嵌入式论文 PDF 阅读器」开发的源码公开项目，希望把个人精读和知识整理的体验做到商用水准。

AI4Understanding is a source-available project built on AI-Embedded Paper PDF Reader. Our goal is a tool for close reading and personal knowledge management that meets commercial standards.

如今ai的发展让我们的文献阅读越来越便捷，但是有时候，我们总还是想要慢下来，为了我们的好奇心和求知欲，为了我们的品味与审美，来认真阅读、学习一些东西。我想个人对知识的理解是我们作为人类而言最宝贵的体验与财富，我们总是会被自然本质的魅力所吸引，而不住地想去理解它，这款产品就是以此为目标诞生的。

AI has made reading research papers easier. Sometimes, though, we want to slow down and let curiosity, a love of learning, and our own sense of beauty guide what we study. To me, coming to understand something for ourselves is one of the most precious experiences we can have as human beings. That understanding is something we get to keep. The beauty of the natural world keeps drawing us in and makes us want to know how it works. That impulse is why I built this tool.

但目前市面上似乎没有好用的，能够加速个人的学习与理解的产品。开发者自己轻度试用了目前市面上类似的产品，包括llm-for-zetore, atlaswork等，也粗略了解了阿里达摩院，heptabase等产品，发现它们在整理文献、知识的方面有着很强大的功能，但是在个人精读方面的使用体验仍然不算丝滑，尤其是当前很多软件喜欢把ai聊天框简单放在右侧栏，就个人体验来说用起来有点别扭，并且仍然需要面临在长对话中反复翻找的困境。

I’ve struggled to find software that really helps me learn and make sense of things more quickly on my own. I briefly tried LLM for Zotero and AtlasWork, and took a quick look at Heptabase and related work from Alibaba’s DAMO Academy. These tools are powerful for organizing papers and notes. When I sit down to read a paper closely, the AI chat that so many apps put in a right-hand sidebar feels awkward to use, and finding an earlier answer still means scrolling back through a long conversation.

顺便说一下，GPT6.3真好用。

By the way, GPT-6.3 is a joy to use.

## 许可证 / License

本项目的原创内容采用 [MIT + NO CLAUDE（MITNC-1.0）](LICENSE)。Anthropic, PBC 及许可证第 2 条列明的其他主体不获授权。其他使用者可按条款修改、分发和商用。再分发时须保留版权声明、许可声明和第 2 条的限制。第三方组件沿用各自的许可证。

Original work in this repository is available under the [MIT + NO CLAUDE License (MITNC-1.0)](LICENSE). The license excludes Anthropic, PBC and the other parties defined in Section 2. Other users may modify, redistribute and use the work commercially under its terms. Redistributors must preserve the copyright and permission notices and the restrictions in Section 2. Third-party components retain their own licenses.

---

[更新与数据保留 / Updates and your data](docs/UPDATING.md) · [隐私说明 / Privacy](docs/PRIVACY.md) · [发布记录 / Releases](https://github.com/Eatastar/AI4Understanding/releases) · [MITNC-1.0](LICENSE)

[rust-release]: https://github.com/Eatastar/AI4Understanding/releases/tag/v0.2.22
[rust-windows-zip]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.22/AI4Understanding-0.2.22-Windows-x64.zip
[rust-mac-arm64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.22/AI4Understanding-0.2.22-macOS-arm64.zip
[rust-mac-x64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.22/AI4Understanding-0.2.22-macOS-x64.zip
[rust-linux-arm64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.22/AI4Understanding-0.2.22-Linux-arm64.deb
[rust-linux-x64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.22/AI4Understanding-0.2.22-Linux-x64.deb

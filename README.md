<h1 align="center">
  <img src="./outputs/client/public/assets/ai4u-logo.svg" alt="AI4U" width="52" height="52" align="middle">
  AI for Understanding
</h1>

<p align="center">
  读到困惑的地方，就在原文旁提问。想明白了，写进自己的 Wiki。<br>
  Ask a question right where you’re reading. When it clicks, write it down in your own wiki.
</p>

<div align="center">

**下载试用版 / Download the preview**

| 版本 / Version | Windows · ZIP | macOS · ZIP | Linux · DEB |
| :--- | :---: | :---: | :---: |
| [Rust 0.2.19][rust-release] | [x64][rust-windows-zip] | [Apple silicon][rust-mac-arm64] · [Intel][rust-mac-x64] | [x64][rust-linux-x64] · [ARM64][rust-linux-arm64] |
| [Electron .99][release] | [x64][windows-zip] | [Apple silicon][mac-arm64] · [Intel][mac-x64] | [x64][linux-x64] · [ARM64][linux-arm64] |

**Rust 版下载包仅 4.45–7.13 MB**，比同平台的 Electron 版小约 **95%**。<br>
**Rust downloads are just 4.45–7.13 MB**, about **95% smaller** than the corresponding Electron packages.

</div>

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

首次打开可试用本地演示，或在工作台的模型菜单选择「配置 API」。发布说明与 SHA-256 校验文件见 [Rust 0.2.19][rust-release] 和 [Electron .99][release]。

Try the local demo or choose **Configure API** from the model menu on the workbench. Release notes and SHA-256 checksums are available for [Rust 0.2.19][rust-release] and [Electron .99][release].

</details>

<details>
<summary>macOS 首次打开受阻（未经 Apple 公证）/ First launch on macOS (not notarized)</summary>

**首次打开受阻时**　如果 macOS 提示无法验证开发者或无法检查应用是否含有恶意软件，先关闭提示。确认 ZIP 来自本项目的 GitHub Release 后，打开 **苹果菜单 → 系统设置 → 隐私与安全性**，向下滚动到「安全性」，找到 AI4Understanding，点 **「仍要打开」**，再点「打开」确认。如果系统提示应用已损坏或会损坏电脑，请停止打开。[Apple 的安全说明](https://support.apple.com/zh-cn/102445)

**If macOS blocks the first launch**　If macOS says it can’t verify the developer or check the app for malware, dismiss the alert. Once you’ve confirmed the ZIP came from this project’s GitHub release, go to **Apple menu → System Settings → Privacy & Security**. Scroll down to **Security**, find AI4Understanding, click **Open Anyway**, then click **Open** to confirm. If macOS says the app is damaged or will harm your computer, don’t open it. [Apple’s safety guidance](https://support.apple.com/en-us/102445)

</details>

## 目前可以做什么 / What you can try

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

**用手柄选一句话。** 右摇杆上下滚动时光标会隐去。动一下左摇杆，光标就回来了。在一句话的首尾各按一次 A 选中它。Windows 上按 X 开始听写，再按一次结束，核对文字后按 A 提问。

**Select a passage with a controller.** Scroll with the right stick to hide the pointer. Move the left stick to bring it back, then press A at each end of the passage. On Windows, press X to start and stop dictation. Check the text, then press A to ask.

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
[rust-release]: https://github.com/Eatastar/AI4Understanding/releases/tag/v0.2.19
[rust-windows-zip]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.19/AI4Understanding-0.2.19-Windows-x64.zip
[rust-mac-arm64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.19/AI4Understanding-0.2.19-macOS-arm64.zip
[rust-mac-x64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.19/AI4Understanding-0.2.19-macOS-x64.zip
[rust-linux-arm64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.19/AI4Understanding-0.2.19-Linux-arm64.deb
[rust-linux-x64]: https://github.com/Eatastar/AI4Understanding/releases/download/v0.2.19/AI4Understanding-0.2.19-Linux-x64.deb

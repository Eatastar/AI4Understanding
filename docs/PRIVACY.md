# 本地数据与模型请求 / Local data and model requests

AI4Understanding 在本机保存阅读资料、聊天、批注、暂存资料、个人 Wiki 和 API 连接配置。API 地址与密钥由你自行配置，不上传到项目方服务器。项目没有自建的密钥托管服务、云端文件库、账号服务或使用情况收集接口。

## 什么保存在本机

- 文件关联或附件副本、提取文字、聊天、批注、追问、星标、阅读位置、暂存资料和 Wiki 条目及历史。
- 各模型连接的名称、接口地址、模型名与回答偏好。
- 手动导出的完整备份和桌面自动备份。完整备份可包含原文件和知识库内容，请按个人资料保管。单独导出的 Wiki 或暂存资料不一定包含对应原文件。
- Electron 版通过系统凭证服务保存模型密钥。系统加密不可用时，连接配置仍可保存，密钥只在本次运行的内存中保留。Linux 的 `basic_text` 回退也按加密不可用处理。
- Windows 上的 Rust 版通过当前系统账户的 DPAPI 加密模型密钥和本地文件关联。macOS 和 Linux 上的 Rust 版使用系统钥匙串保管本机加密密钥，用它加密模型凭证和文件关联。钥匙串不可用时无法保存新密钥。新文献无法安全建立关联时会保留内置副本。

模型配置和凭证独立于聊天数据库，聊天备份不包含模型凭证字段。桌面数据保存在当前系统账户的应用数据目录，与程序目录分开。删除或移动源码和程序文件，不会自动删除个人数据。

桌面版优先关联你明确选取的本地原件。路径经系统加密后仅保存在当前设备，打开时按文件大小和 SHA-256 校验。不会扫描其他目录、修改原件或将关联路径写入导出文件或模型请求。已有副本、完整备份恢复的附件、网络下载的资料，以及无法安全建立关联的文件仍使用内置副本。自动备份默认另存一份经校验的原件，相同内容可跨恢复点共享。在「设置」关闭「自动备份本地原件」后，新恢复点不再保存关联原文件的字节，仍保留文件名、大小、内容指纹、已提取的文字、批注、Wiki 和阅读进度等资料。已有备份不受开关影响。缺少原件及可用备份时，查看原版排版需要重新提供对应文件。

The desktop reader links local files you select when possible. The path is encrypted by the operating system and stays on this device. Each file is checked against its size and SHA-256 digest when opened. The app does not search other folders, modify the original, or include its linked path in exports or model requests. Existing copies, restored attachments, in-app downloads and files that cannot be linked securely remain embedded. By default, automatic backups keep a verified copy shared across recovery points. Turn off **Automatically back up linked originals** in Settings to omit linked file bytes from new recovery points. File names, sizes, hashes, extracted text, annotations, Wiki content and reading positions are still backed up. The switch leaves existing backups intact. If both the original and its backup become unavailable, select the matching file to see the original layout again.

## 什么时候发送数据

打开、翻页、换色、搜索、写普通批注、保存模型配置和切换模型均不调用 AI。

聊天会使用当前对话和所选文档。通过「引用资料」加入批注时，可选择一项或整个分支。候选列表、搜索结果和星标不会自动加入请求。

批注问答使用选区、所属原文和问题。追问可以使用当前分支所需的上级内容、所选回答片段和相关纠正。历史回答上的子批注按绑定的回答版本取材，不自动读取其他聊天、其他文献或无关批注。

Wiki 参考框里的勾选框决定本次 AI 编辑使用哪些参考资料。生成时会按需查询模型能力，再发送指令、编辑目标、所选资料及必要的关联上下文。指令中指定且能定位的原文也可随请求发送。「参考当前 Wiki 已有正文」默认开启，含未保存的修改。取消后只排除编辑目标之外的正文。单纯打开编辑器、移动参考框或勾选资料不会生成草稿。

文档可以使用自动、全文或按需引用。自动模式下，小文件可使用全文提取文字。大文档与请求预算受限时，阅读器会在本机选取相关文字。不会把整个 PDF 文件发送给模型。PDF 选区问答在排版、预算和连接允许时可能自动附一张选区原图，详见下文「PDF 选区的『问 AI』」和「图片批注问答」。

引用批注会在发送时保存一份可查看的内容副本，之后编辑或删除原批注不会静默改写已经发送的聊天；删除对应聊天轮次会删除这份副本。每轮回答下方的“删除本轮”会直接删除本轮问题、全部回答版本及这些回答上的批注，不进入回收站；PDF 原文批注和文件保留。同时清除剩余失败回答的旧请求快照，后续聊天中对被删回答批注的手动引用也会移除，重试不会通过这些缓存带回已删内容。以前的自动备份、迁移存档和导出文件可能仍含旧内容。

「获取列表」向当前连接发送模型列表请求及所需认证。点击「保存并使用」才会保存编辑的连接。

因此，“文件保存在本机”不代表提取文字不会发送给模型，“密钥保存在本机”也不代表调用 API 时无需发送认证。本地保存避免向项目方托管凭证，但不能保证所有环境下绝无泄露；所选服务、中转站及本机环境仍需可信。服务商如何保存请求数据，以服务商规则为准。处理私密资料前，请确认选择的服务和问题范围。

## 手柄与听写 / Controllers and dictation

手柄输入在本机处理。Windows Rust 版只在你主动开始听写后使用麦克风，默认在本机识别。工作台、聊天和批注共用「语音输入设置」。听写结束后，文字先填入输入框，核对并发送后才会交给提问模型。

Controller input stays on your device. The Windows Rust app uses the microphone only when you start dictating. Recognition is local by default. The workbench, chat and annotations share the same dictation settings. You can review and edit the transcript before sending it to the chat model.

开启在线听写后，请在 60 秒内手动结束。本次录音会发送到设置里显示的语音服务，可能产生费用。识别请求不附带书籍、批注、聊天记录或草稿。录音时取消、切出窗口或超时均不上传。已经上传的录音无法撤回。

For online dictation, stop within 60 seconds. Only the current recording goes to the speech service shown in settings. Charges may apply. The request excludes books, annotations, chat history and draft text. Cancelling or switching away while recording, or reaching the time limit, discards the recording. Audio already sent cannot be recalled.

已指定听写连接时，删除连接或更改目标地址会暂停在线听写，请核对后重新保存。仅通过手柄指南开启或沿用旧版设置、尚未指定连接时，使用当前的 DeepSeek 官方连接，或唯一符合条件的官方连接。听写偏好只保存在当前设备，不随资料导出。

If you delete your chosen connection or change its destination, check and save the dictation settings again before recording online. If you enabled online dictation in an earlier version or from the controller guide without choosing a connection, the app uses your active official DeepSeek connection or the only eligible official DeepSeek connection. Dictation preferences stay on this device and are excluded from exports.

## 批注导出和复制 / Exporting and copying annotations

Rust 版将导出的 Markdown 和你选择附带的 PDF、截图保存在系统「下载」目录下的新文件夹中。「复制给 AI」会把所选文字放入系统剪贴板。这两个操作都不会自动向外部 AI 发送材料。将内容粘贴或上传到其他服务前，请检查是否包含不打算分享的原文、笔记或回答。

The Rust app saves the Markdown file and any PDF or screenshots you choose to include in a new folder under Downloads. **Copy for AI** places the selected text on the system clipboard. Neither action sends anything to an external AI service. Check the passages, notes and replies before you paste or upload them elsewhere.

## 主动引用聊天文字 / Explicit text quotations

文字引用与本轮问题一起保存和备份，聊天仍按原设置带入有效聊天与文档资料。它与“只发送选段”的翻译功能不同；批注提问仍不引用聊天或其他批注。删除被引用的聊天轮次时，后续问题中的相关文字引用副本与旧重试缓存也会清除，PDF 引用和原文批注保留。新版本可读取旧备份，含文字引用的备份请使用 v0.1.22 或更新版本恢复。

Text quotations are saved and backed up with the question. Chat still uses valid history and document material according to existing scope settings, unlike selection-only translation. Annotation questions still exclude chat and other annotations. Deleting a quoted chat round clears its later quotation copies and stale retry snapshots while retaining PDF quotations and annotations. Older backups remain readable; restore backups with text quotations using v0.1.22 or newer.

未发送的引用仅在当前界面内存中，关闭程序后不恢复；已发送引用保存所选文字、来源名称及文档/消息版本标识，不包含 API 配置。每次最多 20000 字符，超出时提示缩小选区。阅读重开仅另存本机的文档标识和界面模式，原文件和页码/缩放继续按原机制保存。

Unsent quotations stay only in UI memory and do not survive app closure. Sent quotations store selected text, a source label and document/message version identifiers, without API settings. A selection is limited to 20,000 characters with an explicit error for longer excerpts. Reader reopening stores document identifiers and layout mode separately as local preferences; source files, page and zoom continue using existing storage.

## 代理与 IP

Windows 上的 Electron 版通过 Chromium 读取系统代理设置，每次模型请求前刷新配置。Rust 版通过独立的 HTTP 客户端发送模型请求，代理行为可能与 Electron 版不同。程序不内置代理订阅、代理账号、固定节点或固定公网 IP。

系统代理接收到请求后，可能按其自身规则转发到代理节点，也可能直连。走代理时，服务端通常看到代理出口 IP；直连时则看到当前网络出口 IP。`localhost` / 回环地址的本地模型通常直接在本机连接。网页版的 Node 服务与桌面网络实现不同，不应假定它自动沿用 Windows 系统代理。

参考：[Electron 的代理解析、配置刷新和会话请求说明](https://www.electronjs.org/docs/latest/api/session)。

## 日志和仓库

请求诊断只保留时间、诊断编号、请求类型、接口格式、目标主机、模型名、结果、状态码和耗时等允许字段，不记录请求正文、授权头或密钥。日志仍可能包含用户自定义的模型名称和接口主机，分享前应先检查。

源码仓库不保存运行日志、用户数据库、实际模型配置、环境密钥、聊天备份、个人论文或阅读截图。公开发布包由程序和通用资源组成；使用后生成的个人数据不在发行包内。

反馈问题时请先去除密钥、聊天正文、私人文档、个人路径及代理订阅地址，勿直接提交整个用户数据目录。

## English

The app stores original document bytes, extracted text, conversations, annotations, follow-ups, starred items, collected materials, Wiki entries and their history, reading position and API connection settings locally. You supply the endpoints and keys; the app does not upload them to a project-operated server. The project runs no credential hosting, cloud document library, account service or usage collection endpoint. Model connections and credentials are separate from the conversation database. The Electron app encrypts saved keys through the operating system's credential service. Without encryption, including Linux's `basic_text` fallback, the app saves connection metadata and keeps keys only in session memory. On Windows, the Rust app uses DPAPI under your current Windows account to encrypt API keys and local file links. On macOS and Linux, the Rust app uses Keychain or Secret Service to protect the key that encrypts model credentials and local file links. Without access to that service, it cannot save a new API key. New documents that cannot be linked securely are stored as copies. Full backups can include original attachments, notes and Wiki data. Standalone Wiki and material exports may omit the original files. Backups exclude model credential fields. Interface language is an independent local preference and is not included in these backups.

Reading, turning pages, recoloring, local search and writing personal notes make no AI requests. Chat uses the active conversation and selected documents. You can include an individual annotation or an entire branch. Searching, starring or viewing candidates does not add them to a request.

Annotation questions use the selected passage and the source it belongs to. Follow-ups may include the selected answer excerpt, relevant corrections and the context needed from the current branch. Annotations on earlier answers keep their original version binding. Unrelated chats, documents and annotations are excluded.

In the Wiki editor, checkboxes control the references used for the next AI edit. When you request a draft, the app may query model capabilities before sending your instructions, editing target, checked materials and necessary context. Passages you explicitly request can be included when located. By default, surrounding Wiki text includes unsaved edits. Uncheck the body option to omit the surrounding text while keeping the editing target. Opening the editor or choosing materials does not generate a draft.

Document scope supports Auto, Full text and Relevant excerpts. Small documents can supply their full extracted text. The reader can select relevant passages locally for large documents or limited budgets. The original PDF file is not sent to the model. Questions about PDF selections may automatically include a single cropped image when the layout, budget and connection allow it. See the sections on PDF selections and image annotations below.

An explicit annotation reference stores a visible copy at sending time. Later edits or deletion of the source annotation do not silently rewrite an already sent discussion; deleting its chat round removes the copy. Delete round under each answer permanently removes that question, all answer versions and annotations attached to those answers, without Trash. PDF annotations and files remain. Remaining failed-answer snapshots and later manual references to the removed answer annotations are also cleared, so retries cannot restore deleted content through these caches. Earlier automatic backups, migration archives and exports may still contain old content.

Model discovery sends only a model-list request and authentication, without papers or chat, and does not save or activate a connection. Local storage does not mean authentication or extracted text never leaves the computer. Your chosen provider determines its own data-processing rules.

On Windows, the Electron edition uses Chromium to refresh and read system proxy settings before model requests. The Rust edition uses a separate HTTP client for model requests, so proxy behavior may differ. The app contains no proxy subscriptions, proxy credentials, fixed nodes or fixed public IP. Proxy rules may route a request through a node or directly. A provider normally sees the proxy exit IP for proxied requests and the network exit IP for direct requests. Local loopback model services usually connect directly. The browser version uses a different Node networking path and should not be assumed to inherit Windows system proxy settings.

Diagnostic logs retain only allowed metadata such as time, request ID, type, format, destination host, model name, result, status and duration. They exclude request bodies, authorization headers and keys, but user-defined model names and API hosts may still be sensitive. Review them before sharing. The source repository and release packages contain no personal runtime databases, actual model settings, environment secrets, backups, papers or reading screenshots. Remove keys, private content, personal paths and proxy subscription URLs before reporting a problem; do not submit the whole user-data directory.

## 划词翻译 / Selection translation

目标语言、提示词、快捷键和共享连接标识单独保存在本机，不进入聊天备份。翻译只发送所选文字、提示词与目标语言，不发送整篇论文、所在页、聊天记录、其他批注或聊天偏好。临时译文只在内存中，关闭即丢弃；主动保留为普通笔记后才保存和备份。诊断可标识 translation 请求，但不记录原文、译文或提示词。

The target language, prompt, shortcut and shared connection ID are separate local preferences outside conversation backups. Translation sends only the selection, prompt and target language, without the paper, page, chat history, other annotations or chat preferences. Temporary results remain in memory until closed; Keep creates a plain note included in normal storage/backups. Diagnostics can identify translation requests, but omit source text, translations and prompts.

点击 PDF 外部网页链接会在系统浏览器打开对应 HTTP/HTTPS 地址，后续网页访问由浏览器处理；文内跳转不访问外部服务。
External PDF web links open their HTTP/HTTPS addresses in the system browser, which handles subsequent browsing. Internal PDF navigation contacts no external service.


## 聊天阅读位置 / Chat reading position

聊天阅读位置只在本机保存对话/回答标识及显示位置，不复制聊天正文、PDF 文字或密钥，不进入聊天备份，也不发送给 AI。回收站中的对话可继续保留位置以供恢复，永久删除对话时清理其位置记录。

Chat reading preferences store only local conversation/reply identifiers and display positions. They contain no message text, PDF text or credentials, are excluded from conversation backups and are never sent to AI. Recycled conversations retain their preferences for recovery; permanent conversation removal clears the saved position.

## PDF 选区的「问 AI」 / Ask AI about a PDF selection

在 PDF 中选中文字后提交「问 AI」，阅读器会把问题和文字上下文发送给当前连接。客户端在本机检查选区排版。如果上下标、横线或多行对齐等排版可能影响含义，且当前连接和预算允许，请求会附上至多一张该选区的原图。普通正文按文字发送。单纯划选或打开「查看原文」只在本机显示资料。如果已附选区原图，或因限制改用文字，回答下方会注明。

Submitting Ask AI for selected PDF text sends the question and its text context to the current connection. The reader checks the selection’s layout locally. When features such as shifted baselines, overbars or aligned rows may affect meaning, and the connection and budget allow it, the request includes up to one crop of the selection. Ordinary prose is sent as text. Selecting text or opening the source preview displays the material locally. A note below the answer indicates when a crop was sent or why the reader used text only.

## 图片批注问答 / Image Q&A annotations

在手动图片批注中，提交问题时会向所选连接发送原色选图、圈画、问题和所属文档的文字资料。小文件默认提供全文，大文件按需引用，资料范围限于所属文档。重新提问成功后才替换原问答和圈画。用户可在设置中标记纯文字连接，提前阻止手动图片请求。对于能力未知的连接，客户端根据服务返回的明确错误提示用户，不另发探测图片。

Submitting a manual image annotation sends its original-color crop, markings, question and source-document text to the selected connection. Small files use full text and large files use relevant excerpts by default. This material excludes chats and other annotations. A new answer and its markings replace the previous ones after a successful reply. Marking a connection as text-only in settings blocks manual image requests. For a connection with unknown capabilities, the client reports an explicit image error from the service without sending a separate probe image.

保存和备份只新增文档关联、页码、相对选区及矢量笔迹，不为每条图片批注持久保存截图或 Base64。重新打开时从已保存 PDF 还原选图；原 PDF 仍按原附件机制保留。派生原色选图采用最多 32 MiB / 24 项的临时缓存，发送图片最多 1 MiB、最长边 1800px、200 万像素；活动预览、合成画布与 PDF 页面内存另计，收起或关闭后释放相应资源。图片批注备份请用 v0.1.26 或更新版本恢复。

Storage and backups add only the document association, page, normalized region and vector markings, without a persisted screenshot or Base64 copy for each annotation. Images are regenerated from the saved PDF; the original PDF remains an attachment. Derived original-color crops use a transient cache capped at 32 MiB / 24 entries. A transmitted image is capped at 1 MiB, 1800px per edge and two million pixels. Active previews, compositing canvases and PDF page memory are separate and released when no longer needed. Restore image-annotation backups with v0.1.26 or newer.

圈画、预览和切换连接不发起模型请求。图片内容和 Base64 不写入文字上下文快照、API 配置或诊断日志。图片问答的连接选择只另存一个本机共享连接标识，不复制密钥，不进入聊天备份。所选服务会接收到主动发送的图片与资料，应依其数据处理规则使用。

Drawing, previewing and switching connections make no model request. Image bytes and Base64 are excluded from text context snapshots, API configuration and diagnostic logs. The image-model preference stores only a local shared-connection ID, without duplicating keys or entering conversation backups. Your chosen service receives images and material you explicitly send and applies its own data-processing rules.

## 新增界面语言 / Additional interface languages

语言选择框改为单层轻边框，去掉原来的棕色焦点框。界面新增西班牙语、日语、繁体中文、德语、阿拉伯语和法语，含简体中文及英语共八种语言；主要操作界面本地化，部分帮助和技术诊断回退英文。阿拉伯语界面从右向左排列，PDF、图表、公式、代码及原始内容保留各自方向。语言选择仅保存在本机，不会翻译或改写论文、聊天与批注正文。

The language picker uses one subtle border, replacing the brown focus frame. Spanish, Japanese, Traditional Chinese, German, Arabic and French join Simplified Chinese and English. Core controls are localized; some help and technical diagnostics fall back to English. Arabic uses a right-to-left interface while PDFs, figures, formulas, code and source content retain their own direction. Language preferences stay local and do not translate or rewrite papers, conversations or annotation content.

批注和临时译文的手动尺寸只作用于本次窗口。批注字号、Wiki 参考框的位置和大小是单独的本机界面偏好。尺寸设置不复制批注内容或模型凭证。

Manual sizes for annotations and temporary translations apply to the current popup. Annotation text size and the Wiki reference panel’s position and size are separate local preferences. Layout settings do not copy annotations or model credentials.


## 请求语言偏好 / Request language preferences

界面语言和翻译目标模式仍保存在本机，不进入聊天备份。下一次 AI 提问会在请求提示词中带入默认回答语言；翻译请求带入实际目标语言和所用提示词。只切换语言不联网、不自动翻译已有内容，不修改密钥、地址或自定义偏好。失败请求的重试保留原请求语言。

Interface language and translation target mode remain local preferences outside conversation backups. Fresh AI requests include a default answer-language instruction; translation requests include their resolved target language and prompt. Switching language alone makes no network request, translates no existing content and changes no keys, endpoints or custom preferences. Failed retries retain their original request language.

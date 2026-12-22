# 升级并删除旧版：一步一步操作 / Update and remove the old app

**升级 Rust 试用版至 0.2.22**　先备份并退出旧版。在原电脑、原系统账户下升级 0.2.x 时，无需重复导入资料或重新配置模型。Windows 用户请将 ZIP 全部解压到新文件夹，双击 `AI4U-Native.exe`。macOS 和 Ubuntu 用户请按下方对应平台的步骤更新。核对阅读资料和模型连接后再清理旧程序。

**Updating the Rust preview to 0.2.22**　Back up your work and quit the old app. If you’re updating from 0.2.x on the same computer and user account, your library and saved model connections carry over. On Windows, extract the entire ZIP into a new folder and double-click `AI4U-Native.exe`. For macOS and Ubuntu, follow the platform instructions below. Check your library and connections before removing the old app.

**Ubuntu 24.04 和 26.04 LTS**　两个版本按处理器架构共用安装包。用系统更新安装最新的 WebKitGTK，再通过「应用中心」或在下载目录运行 `sudo apt install ./AI4Understanding-0.2.22-Linux-x64.deb`。ARM64 设备请用文件名以 `-arm64.deb` 结尾的包。安装时会为阅读器配置专用的 AppArmor 规则，让 WebKit 能创建沙箱。请从应用菜单启动，保留系统安全设置。

**Ubuntu 24.04 and 26.04 LTS**　Both releases use the same package for each processor architecture. Install system updates for WebKitGTK, then open the DEB in App Center or run `sudo apt install ./AI4Understanding-0.2.22-Linux-x64.deb` from your download folder. On ARM64, use the file ending in `-arm64.deb`. The installer sets up an app-specific AppArmor profile so WebKit can create its sandbox. Launch the reader from the applications menu and keep system protections enabled.

## 从旧版迁移 / Migrating from earlier versions

Electron 版已停止维护。以往的安装包保留在 [GitHub Releases](https://github.com/Eatastar/AI4Understanding/releases)，供需要找回旧资料的用户使用。后续更新只提供 Rust 版。

The Electron edition is no longer maintained. Earlier installers remain in [GitHub Releases](https://github.com/Eatastar/AI4Understanding/releases) for readers who need to recover older libraries. Future updates will be for Rust only.

**首次从 Electron 切换到 Rust**　两个版本各自使用独立的资料库。先从旧版导出一份完整备份，再在 Rust 版空白资料库中导入，检查文献、批注和 Wiki。保留旧版和原件，直到确认资料无误。备份不含模型密钥，请重新配置模型连接。

**Switching from Electron to Rust for the first time**　The two editions use separate libraries. Export a full backup from Electron, import it into an empty Rust library, and check your documents, annotations and wiki. Keep the previous app and your originals until you’ve verified the import. Backups exclude API keys, so set up your model connection again.

**preview.103 自动备份本地原件**　在工作台打开「菜单 → 设置」，此项默认开启。关闭后，新建的本机恢复点仍包含聊天、批注、Wiki、暂存资料、阅读进度和内置附件。关联的本地文件只记录内容指纹、大小及阅读所需的资料。请保管好原文件。切换设置不会清理已有备份。两类恢复点各自轮换，各保留最近 5 份普通备份和 2 份升级前备份。

**Automatically back up linked originals in preview.103**　Open **Menu → Settings** on the home screen. This option is on by default. Turn it off to keep backing up chats, annotations, Wiki pages, saved cards, reading positions and embedded attachments while omitting the original bytes of linked files. Keep the originals safe. Changing the setting leaves existing backups intact. Each type retains its own five most recent regular backups and two pre-update backups.

「立即备份」遵循此开关。「导出备份」仍会打包原件。列表中标记为「不含关联原件」的恢复点按原样导出，恢复时请使用 .103 或更新版本。若出现提示，请重新选择内容完全相同的原件。新版本可正常读取原有备份。

**Back up now** follows this setting. **Export backup** still includes the original files. Exporting a specific recovery point marked **Linked originals excluded** preserves that omission. Restore it with .103 or later and select the matching originals if prompted. Earlier backups remain readable.

**preview.102 本地文件关联**　旧附件继续使用原有副本。新打开的本地文件优先关联原件。移动或改名后，直接打开新位置的文件，或点阅读页的「重新关联原件」。只有内容完全相同才会接回原批注和 Wiki 引用。修改过的文件单独打开，旧版可从已有备份阅读。请保留原件和备份。

**Linked files in preview.102**　Existing attachments keep their stored copies. New local files are linked when possible. After moving or renaming a file, open it at its new location or choose **Relink original** in the reader. Only an exact match reconnects the annotations and Wiki references. An edited file opens separately. You can still read the original if a backup is available. Keep your originals and backups.

**换电脑或回退**　请在新版中导出完整 JSON。恢复会写入可独立使用的附件副本，无需原路径。添加关联文件后，请继续用 preview.102 或更高版本打开这份资料库。旧版无法直接读取关联记录。如需回退，请将完整备份恢复到单独的空白配置。

**Moving to another computer or rolling back**　Export a full JSON backup from the new app. Restoring it creates self-contained attachments without relying on the original paths. Once you add linked files, use preview.102 or later with this library. Older versions cannot open linked records directly. To roll back, restore the full backup in a separate, empty profile.

**从 preview.96 或更早版本升级**　请在旧版中先导出完整备份，另存一份。preview.97 开始支持在手写笔记上连续追问。preview.96 的校验器无法读取带有这类新追问的记录。需要回退时请保留新版资料，并使用升级前的备份。该备份不包含升级后的新增内容。

**Upgrading from preview.96 or earlier**　Export a full backup in the old app and keep a separate copy. Starting with preview.97, personal notes can have follow-up conversations. The preview.96 validator cannot read notes containing these new follow-ups. For a rollback, keep the newer library intact and use your pre-upgrade backup. It will only contain the work you had saved at that time.

## macOS 和 Linux 试用版 / macOS and Linux previews

先在「备份与恢复」导出一份完整备份，再正常退出。Mac 用户下载适合芯片的 ZIP，解压后替换「应用程序」里的 `AI4Understanding.app`。Ubuntu 用户安装同架构的新版 `.deb`。重新打开并确认资料无误后，再清理旧的下载文件。换电脑或操作系统时，请使用完整备份迁移，并在新环境中重新配置模型连接。

Export a full backup from **Backup & restore**, then quit the app. On Mac, unzip the build for your chip and replace `AI4Understanding.app` in Applications. On Ubuntu, install the newer `.deb` for the same architecture. Reopen the app and check your library before removing old downloads. When moving to another computer or operating system, restore the full backup and configure your model connection again.

如果 Ubuntu 没有图形安装程序，在下载目录打开终端，运行 `sudo apt install ./文件名.deb`，将文件名换成实际下载的名称。

If Ubuntu has no graphical installer, open a terminal in the download folder and run `sudo apt install ./filename.deb`, replacing `filename.deb` with the name of your download.

## Windows 旧版更新（仅限 Electron）/ Windows updates (Electron only)

发行包内的中英双语 TXT 名称：`READ-ME-FIRST-Update-and-Data-Migration.txt`。

适用于在同一台电脑、同一个 Windows 账户中更新桌面版。AI4Understanding（AI4U）沿用原 AI-Embedded Paper PDF Reader 的本机资料。

**照这个顺序做：留一份备份 → 退出旧版 → 解压新版 → 确认资料 → 删除旧版。**

程序和资料分开保存。正常更新时，新版直接读取原来的本机资料，不需要手动搬数据库，也不需要先导出再导入。下面的备份步骤是额外保险。

## 第 1 步：先留一份备份（推荐）

1. 打开阅读器。v0.1.34 及以上可在首页左上角点击“菜单”→“备份与恢复”；更早版本先点聊天按钮进入聊天模式，再点击左下角“备份与恢复”。
2. “导出范围”选择“全部记录（含回收站）”，点击“导出备份”。
3. 把下载的 `.json` 文件放到桌面或其他单独的文件夹。不要放在准备删除的旧程序文件夹里。

完整备份包括聊天、回答版本、笔记、批注、图片选区与笔迹，以及已导入的 PDF 原文件。API 连接配置和密钥不包含在这份备份中；同机更新时，它们继续保留在原本的资料目录里。

## 第 2 步：正常退出旧版

点击旧版窗口右上角的 ×，等待保存完成、窗口消失。此时先保留旧程序文件夹，暂时不要删除。

## 第 3 步：完整解压新版

1. 下载新版 Windows ZIP，文件名形如 `AI4Understanding-VERSION-Windows-x64.zip`。VERSION 是版本号。
2. 右键 ZIP，选择“全部解压”或解压软件里的“解压到…”。
3. 解压到一个新的、带版本号的文件夹。
4. 保留解压出来的全部文件。不要在 ZIP 内直接运行，也不要只把 EXE 单独拖出来。

## 第 4 步：打开新版，检查原来的资料

1. 进入刚才解压的新文件夹，双击 `AI4Understanding.exe`。
2. 查看窗口中的版本号是否与刚下载的一致。
3. 打开以前读过的文档、批注、历史聊天和知识库，确认资料可以查看。
4. 打开模型设置，确认原来的连接仍在。

**如果旧资料已经出现，直接继续使用，不要再把备份导入一遍。** 同机同账户更新会自动沿用原资料；v0.1.33 首次打开已有资料时，还会先建立经过校验的升级检查点。

## 第 5 步：确认无误后，再删除旧版

例如，现在有下面两个程序文件夹：

- `AI-Embedded-Paper-PDF-Reader-0.1.32-Windows-x64`：旧版，确认资料正常后可以删除。
- `AI4Understanding-VERSION-Windows-x64`：新版，保留整个文件夹。

旧版的 ZIP 和对应 `.sha256` 校验文件也可以删除。第 1 步导出的 `.json` 备份先留着。

如果自己曾把论文、备份等文件放进旧程序文件夹，先把这些文件移到别处，再删除旧文件夹。找不到旧程序位置时，可以右键旧版快捷方式，选择“打开文件所在的位置”。

## 第 6 步：以后从新版启动

以后从新文件夹中的 EXE 启动。旧桌面快捷方式可能还指向旧文件夹，需要为新版重新创建快捷方式；删除旧快捷方式本身不影响资料。

## 如果新版没有显示旧资料

1. 先不要删除旧版，也不要清理本机资料目录。
2. 在新版中打开“备份与恢复”，点击“从文件恢复”。
3. 选择第 1 步保存的 `.json` 完整备份，等待完成。
4. 再检查 PDF、批注和聊天，确认后再删除旧版。正常打开新版时，从文件恢复会添加为新对话；读取失败后的恢复界面会先保留原记录副本。

如果没有提前导出备份，先回到旧版导出，再按上面的步骤恢复。不要用删除资料目录的方式排查问题。

## 已经删了旧版怎么办？

如果只删了旧程序文件夹或旧 ZIP，先直接打开新版，通常仍能读取原资料；不需要重新安装旧版来搬文件。资料另存于 `%APPDATA%\MarginChat`，不在程序文件夹中。

如果没有看到旧资料，可以使用之前导出的完整备份恢复。没有备份时，先保留现状和原资料目录，不要继续清理它。

## 哪些可以删，哪些要留？

- 可以删：确认更新成功后的旧程序文件夹、旧 ZIP、旧 ZIP 的校验文件、旧快捷方式。
- 要保留：新版的整个程序文件夹、自己的论文和导出的备份。
- 不要为了清理旧版而删除：`%APPDATA%\MarginChat`，以及其中的 `Session`、数据库或 `Backups`。这些属于本机资料，不是旧安装包。用户不需要进入这个目录进行正常升级。

## 换电脑、换 Windows 账户或浏览器版转桌面版

这些情况需要使用备份迁移：在旧环境导出完整备份，把 `.json` 文件复制到新环境，再在新版“备份与恢复”中点击“从文件恢复”。API 连接和密钥需要在新环境重新配置。

## 兼容与后续更新

v0.1.33 保留 v0.1.32 的资料目录、固定本机地址、数据库版本和记录格式。正常退出新版后，可重新打开保留的 v0.1.32；v0.1.32 也能恢复新版导出的紧凑完整备份。最近两份受保护升级检查点独立于普通五份自动备份轮换。

以后更新也遵循“先确认新版资料正常，再删除旧程序”的顺序。任何需要改变数据格式的版本，都必须先建立可恢复检查点，并说明兼容和回退范围。各未来版本是否允许回退，以对应发布说明为准。

---

# Windows update and removal for Electron users

The bilingual TXT in the release is named `READ-ME-FIRST-Update-and-Data-Migration.txt`.

These steps apply to updates on the same computer and Windows account. AI4Understanding (AI4U) uses the profile of AI-Embedded Paper PDF Reader.

**Back up → exit the old app → extract the new ZIP → check your data → remove the old app.** The app and your profile are stored separately. Same-account updates reuse the profile automatically; exporting and importing is not normally required. The backup is an extra precaution.

1. **Keep a backup first (recommended).** In v0.1.34 or later, choose **Menu → Backup & restore** at the top left of the start page. In earlier versions, open chat mode first, then choose **Backup & restore** at the lower left. Select **All records (including trash)** and click **Export backup**. Save the `.json` on your desktop or elsewhere outside the old program folder. It includes chats, answer versions, notes, annotations, figure regions/markings and imported PDFs, but excludes API connections and keys.
2. **Exit the old app normally.** Click × and wait for saving to finish and the window to disappear. Keep its folder for now.
3. **Fully extract the new ZIP into a new folder.** Use a separate folder with the new version number. The ZIP is named `AI4Understanding-VERSION-Windows-x64.zip`, with VERSION replaced by the version number. Keep all accompanying files together.
4. **Open and check the new app.** Run `AI4Understanding.exe` from the new folder. Verify the version and open your existing documents, annotations, chats and knowledge base. Check your saved model connections. If your data is present, continue using it. The app creates a verified upgrade checkpoint when it first opens a profile from an earlier version.
5. **Remove the old version folder after verifying the update.** You can remove the old program folder, ZIP and checksum. Keep the entire new folder and your exported backup. Move personal files out of the old program folder before removing it.
6. **Launch the new app from now on.** Replace old desktop shortcuts with shortcuts to the new EXE. Removing an old shortcut does not delete data.

**If old data does not appear:** keep the old version and profile. In the new app, choose **Backup & restore → Restore from file**, select the complete `.json`, and recheck the contents before removing the old app. In normal operation, restoring adds new conversations; the recovery screen shown after a read failure preserves the prior records before replacement. If you have no export yet, use the old app to create one.

**Already deleted the old program?** If you removed only its program folder or ZIP, open the new app first: your data normally remains in `%APPDATA%\MarginChat`. You do not need to reinstall the old app merely to move files. If data is missing, restore an existing export; otherwise retain the profile while investigating.

**Keep:** the complete new program folder, your PDFs and exported backups. Do not delete `%APPDATA%\MarginChat`, its `Session`, databases or `Backups` as part of removing an old version. Normal updates do not require opening that profile folder.

**Different computer/account, or browser-to-desktop:** export a complete backup in the old environment, copy the `.json` to the new one, and restore it there. Configure API connections and keys again. On a same-account update, the existing API settings stay in the original profile.

v0.1.33 preserves v0.1.32's profile, fixed local origin, database version and record format. Exit the new app before reopening a retained v0.1.32; that version can restore new compact complete backups. The latest two protected upgrade checkpoints are separate from the five rolling ordinary backups. Future updates must create recoverable checkpoints before format changes and document compatibility and rollback limits.

## v0.1.36 的自动备份变化 / Automatic backups in v0.1.36

日常更新与 JSON 导出、恢复的操作不变。自动备份现在把记录文件和附件分开保存：同样内容的 PDF 等附件，在 `Backups/Attachments/` 中只保存一份，多个恢复点共同引用。第一次成功建立新版检查点后，程序逐份校验旧自动备份，只有新副本和保护信息安全写入后才移除旧副本；损坏或暂不支持的旧布局保留原文件，并按原有保留规则轮换。处理过程中不会改写主资料库的原文、聊天或批注，也不调用 API。

Normal updates, JSON export and restore use the same steps. Automatic backups now separate records from attachments: identical PDFs and other files have one copy in `Backups/Attachments/`, shared by recovery points. After the first successful new checkpoint, the app verifies and converts older automatic backups individually. It removes originals only after replacements and protection information are durable; damaged or unsupported layouts are left intact and rotate under existing retention rules. The conversion does not rewrite the primary library, chat or annotations and calls no API.

**搬资料时仍推荐在“菜单 → 备份与恢复”导出完整 JSON。** 导出的 JSON 自带所有附件，可单独导入；本地的 `.snapshot.json` 只是恢复记录，不能只拿这一个文件搬家。如果手动复制整个自动备份目录，必须把 `Backups` 连同内部 `Attachments` 和索引文件一并保留，切勿单独删除共享附件。

**For moving data, keep exporting complete JSON through Menu → Backup & restore.** Exported JSON contains every attachment and can be imported alone. A local `.snapshot.json` is only a recovery record, so it is not a standalone transfer file. A manual copy of the automatic backup directory must include all of `Backups`, including `Attachments` and index files. Do not remove shared attachments individually.

主资料库格式与固定数据位置不变，旧程序仍可读取主资料；但新版共享恢复点需要 v0.1.36 或更新版本读取。需要回退旧程序时，先导出一份完整 JSON，留在程序目录之外。API 连接和密钥依然不包含在这份导出中。

The primary database format and fixed data location are unchanged, so older apps can still open the primary data. Shared recovery points require v0.1.36 or later. Before downgrading, export complete JSON outside the program folder. API profiles and keys remain excluded from that export.

## 删除历史备份 / Delete historical backups

v0.1.37 可在“菜单 → 备份与恢复”中点击每条记录旁的垃圾桶，确认时间和用途后删除。它只移除历史恢复点，不删除当前聊天、笔记、批注或 PDF；仍被其他恢复点引用的附件继续保留。升级前恢复点也允许删除。之后仍会每 10 分钟按变化备份，正常退出及手动操作也可建立新点；不是关闭自动备份。

In v0.1.37, choose Menu → Backup & restore and click a record’s trash icon. Confirm its timestamp and purpose before deleting. This removes only a historical recovery point, preserving current chats, notes, annotations and PDFs and any files referenced by other points. Pre-upgrade points can also be deleted. Changed data continues to be backed up every 10 minutes, on normal exit, or manually; deletion does not disable automatic backups.

## v0.1.39 电子书兼容 / Ebook compatibility

从旧版升级，原有 PDF、聊天、笔记、API 连接和资料路径保持兼容。完整备份现在也包含 EPUB/MOBI/AZW3 原书及章节批注，不包含 API 密钥。

升级后正常使用新版即可。**一旦导入电子书，不要再用 v0.1.38 或更早的程序编辑这份资料**：旧版无法识别新增格式，不能作为查看新电子书笔记的方式。如需回退，请先在新版导出完整 JSON，并保留升级前恢复点。普通“恢复为新对话”会合并记录，不会把当前资料整体回滚；不能靠这一操作让旧版识别电子书。本版不提供含电子书资料的一键降级，请继续使用新版，或单独安排经过核对的数据恢复。

Upgrading preserves existing PDFs, chats, notes, API connections and the profile location. Complete backups now include original EPUB/MOBI/AZW3 files and chapter annotations, excluding API keys. **After importing an ebook, keep using v0.1.39 or later.** v0.1.38 and earlier cannot interpret the new format records. If rollback is necessary, first export a full JSON in the new version and retain pre-upgrade checkpoints. Normal Restore as new conversations merges records; it does not roll the profile back or make ebook data readable by older apps. One-click downgrade of a profile containing ebooks is not provided; keep using the new app or arrange a separately verified recovery.

含有电子书的资料不提供“兼容旧版导出”；请选择默认的新版本备份，原书、聊天和笔记都可完整保留。

Legacy-format export is blocked for records containing ebooks. Use the default current-version backup to retain original books, chats and notes in full.

## v0.1.40 整体缩放 / Page zoom

正常退出旧版，再完整解压新版并运行 EXE，即可继续使用已有聊天、原文笔记、电子书和 API 连接。新版只在每本书的阅读偏好中增加缩放和横向位置，没有更改主资料库或备份格式，无需手工搬数据。确认新版正常后可删除旧程序目录、旧 ZIP 和对应 SHA-256 文件；保留 `%APPDATA%\MarginChat` 和自己导出的备份。

打开 PDF 或电子书时，原字节保存为本机资料库中的副本，批注和问答单独保存，原文件不会被修改。相同内容会优先复用已有记录。程序目录与这些资料分开，删除旧版程序文件不等于删除原书或笔记。

Exit the old app, fully extract the new ZIP and run its EXE to keep using existing chats, source notes, ebooks and API connections. This version only adds zoom and horizontal position to per-book reading preferences; the main database and backup formats are unchanged, with no manual migration required. After verification, remove old program folders, ZIPs and checksum files while retaining `%APPDATA%\MarginChat` and your exported backups.

Opening a PDF/ebook stores a local library copy of its original bytes, with annotations and Q&A saved separately. The original file is never modified, and identical contents reuse existing records when available. Program files and reading data are separate; removing an old app folder does not remove your books or notes.

## v0.1.42 电子书排版与快译 / Ebook typography and repeat translation

电子书右上角的 **Aa 排版** 取代锁定按钮。字号、行距和正文宽度继续按书保存，旧版已保存的参数会沿用；窗口或分栏实际改宽时可自动重排。双指、Ctrl+滚轮或加减按钮只改变缩放倍率。误关快译后，只要原文仍可见，再按原快捷键即可重译。

同一电脑账户下，正常退出旧版、完整解压并运行新版即可保留原资料。资料库和备份格式不变；手动 JSON 备份包含阅读资料，不包含本机显示偏好。新版确认可用后可删除旧程序目录、ZIP 和校验文件，保留个人资料目录。

**Aa Typography** replaces the ebook lock. Existing font size, spacing and text width carry forward per book. The layout can reflow as the reading pane changes width; pinch, Ctrl+wheel and +/− change only the scale. If you close a translation, press the same shortcut while the passage is still visible to translate it again.

On the same computer/account, exit the old app and fully extract and run the new one to retain your profile. Database and backup formats are unchanged. Manual JSON backups contain reading data, not local display preferences. Once verified, old program folders, ZIPs and checksums can be removed while keeping the personal profile.

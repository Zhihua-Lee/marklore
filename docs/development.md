# 开发指南

[返回 README](../README.md) · [使用指南](user-guide.md) · [验证记录](../VERIFICATION.md)

本指南面向参与开发的人。自有代码与文档采用 MIT 许可证，见 [LICENSE](../LICENSE)。

## 环境准备

| 工具       | 项目开发基线                                                                                      |
| ---------- | ------------------------------------------------------------------------------------------------- |
| 操作系统   | Windows；当前桌面打包目标为 Windows 目录包。                                                      |
| Node.js    | 24                                                                                                |
| pnpm       | 11                                                                                                |
| 浏览器测试 | 装有 Playwright 的 Chromium headless shell 时用它，否则用 Microsoft Edge（`channel: "msedge"`）。 |

依赖版本由 [package.json](../package.json) 与 [pnpm-lock.yaml](../pnpm-lock.yaml) 管理。首次安装和 Electron 下载需要联网；日常使用不依赖网络服务。

```powershell
git clone https://github.com/Zhihua-Lee/marklore.git
cd marklore
pnpm install --frozen-lockfile
```

依赖安装失败时先检查锁定版本与下载环境，不要为绕过安装错误随意改写锁文件。

## 开发流程

### 桌面应用

```powershell
pnpm build
pnpm start
```

前端构建输出到 `dist/`，Electron 从 `desktop/main.mjs` 启动。修改前端后重新构建并启动；修改主进程或 preload 后需要重启桌面应用。

需要隔离配置与草稿时，可在启动前指定数据目录，例如：

```powershell
$env:FOLIO_DATA_DIR = Join-Path $env:TEMP "marklore-dev"
pnpm start
Remove-Item Env:FOLIO_DATA_DIR
```

使用单独目录，不要与日常应用或其他运行实例共享。移除环境变量不会删除该目录中的数据。

### 浏览器 UI

```powershell
pnpm dev
```

该服务用于界面开发与浏览器测试，不提供原生文件访问或桌面导出。它不能代替 Electron 原生验证。

## 测试

在仓库根目录运行。修改涉及桌面渲染内容时，先执行 `pnpm build`，确保原生测试使用最新前端。

| 命令                            | 覆盖范围                    |
| ------------------------------- | --------------------------- |
| `pnpm test`                     | Node 单元测试与规则向量。   |
| `pnpm test:ui`                  | Playwright 浏览器交互回归。 |
| `pnpm test:native`              | Electron 桌面基础流程。     |
| `pnpm test:native-safety`       | 原生文件操作安全。          |
| `pnpm test:native-menu`         | 原生菜单与相关入口。        |
| `pnpm test:native-export`       | 桌面 PDF／HTML 导出。       |
| `pnpm test:native-background`   | 托盘、后台与恢复行为。      |
| `pnpm test:native-drop-copy`    | 拖入文件与代码复制。        |
| `pnpm test:native-editing`      | 桌面编辑流程。              |
| `pnpm test:native-navigation`   | 系统前进／后退与阅读位置。  |
| `pnpm test:native-image-access` | 本地图片授权与错误说明。    |
| `pnpm test:native-gpu`          | 关闭 GPU 时照常显示。       |
| `pnpm test:native:all`          | 依次运行全部原生套件。      |
| `pnpm format:check`             | Prettier 格式检查。         |

浏览器测试通过 [playwright.config.mjs](../playwright.config.mjs) 启动 Vite，并使用本机 Microsoft Edge。原生测试使用合成笔记和隔离的临时目录，不应改用个人笔记进行自动化回归。原生测试都经 [tests/launch-app.mjs](../tests/launch-app.mjs) 启动应用，它设置 `FOLIO_TEST_INACTIVE=1`（单独运行一个套件也一样）：应用建的每个窗口（[desktop/automated.mjs](../desktop/automated.mjs)）都不激活、放在所有显示器之外、不进任务栏，居中或改大小把它挪回屏幕时会被移回去；仍然显示，所以照常绘制、截图和悬停。Chromium 的遮挡检测也关闭，以免它停止绘制屏幕外的窗口。启动失败只写到 stderr，不弹对话框。这类运行也不建托盘图标；测试托盘的套件（`tests/native-background.mjs`）另设 `FOLIO_TEST_TRAY=1`。托盘图标在应用退出时移除，`app.exit` 也一样。

- 导航与滚动相关的用例会在 `default`（平滑滚动）和 `reduced-motion` 两个 Playwright 项目中各跑一次；新增此类用例时，把文件加入配置中的 `motionSpecs`。
- UI 用例通过 [tests/ui/fixtures.js](../tests/ui/fixtures.js) 模拟 `window.folio`：`installFolio(page)` 后用 `folioTest.mock({...})` 只写与本用例相关的方法。它与 `desktop/preload.cjs` 的接口列表保持一致（由单元测试校验），并按主进程的规则合并恢复草稿。
- 编辑模式的编辑器（`src/rich/`）由 `tests/ui/rich-*.spec.js` 覆盖：读入再写回逐字节不变、只改动打字处、输入法组字、公式、列表、表格、链接、图片、折叠块、行内 HTML、查找替换、格式工具栏、标记、光标在各种块之间移动，以及 Typora 式输入。共用的启动与选择工具在 `tests/ui/rich-helpers.js`。
- 已有开发服务器时，设置 `FOLIO_BASE_URL`（如 `http://127.0.0.1:5173`）可跳过自动启动。浏览器：装有 Chromium headless shell（`playwright install chromium-headless-shell`）时用它，否则用 Edge；`FOLIO_BROWSER_CHANNEL="msedge"` 强制用 Edge，`""` 强制用 headless shell。无头 Edge 每打开一页就建一个隐藏窗口，Windows 资源管理器为每个这样的窗口留下约 6 个 GDI 对象、直到它重启才释放；资源管理器的 GDI 对象接近 9000 时会自行结束（任务栏、托盘和菜单变空白），整轮 UI 测试就要几千个。headless shell 不建窗口，没有这项开销。
- UI 测试、原生套件（`tools/run-native-suites.mjs` 在每个套件前、`tests/launch-app.mjs` 在每个套件第一次启动前）开始前读取任务栏资源管理器的 GDI 对象数（[tools/explorer-gdi.mjs](../tools/explorer-gdi.mjs)），超过 6000 时不启动并说明原因；`FOLIO_EXPLORER_GDI_LIMIT` 可改这个上限。直接运行 `tools/explorer-gdi.mjs` 打印一行当前数值和上限（读不到时说明原因），超过上限时退出码为 1。空闲的原生测试实例和它开关的 Electron 窗口不增加资源管理器的 GDI 对象。

### 规则向量

[tests/vectors](../tests/vectors/README.md) 把笔记的名字与文件名、标题锚点、目录文件的解析和各种修改、改名或移动后的链接改写、提议的定位与显示、标记的重新定位、设置的读回等规则写成与语言无关的数据：每条规则一个 JSON 文件，文件路径就是规则名，每个用例给出输入和应得的输出。数据里不出现函数名、markdown-it 的 token 或 ProseMirror 的位置；文本中的位置写成行和列（都从 1 起，列按 Unicode 码点计）。`ai-store/schemas` 是数据目录 `ai` 文件夹中各文件的 JSON Schema（draft 2020-12），附正例和反例。

[tests/vectors.test.mjs](../tests/vectors.test.mjs) 用当前的 JavaScript 实现逐条核对（`pnpm test` 包含它），并让应用和 MCP 服务器实际写一遍 `ai` 文件夹，检查写出的文件符合这些 schema。以后用其他语言实现时，照 README 写一个读同样数据的测试即可。改动规则时同时改向量；新用例可以先不写 `expected`，以 `VECTORS_FILL=1` 运行一次补上当前结果，看过无误再提交。

### 纯模块

下列 `desktop/` 模块只含规则：不读写文件，不引入 Electron、Node 内置模块、npm 包或页面代码，也不用它们的全局对象，页面、主进程和 MCP 服务器都可以直接引入，日后也最容易照搬到其他语言：`note-names`、`slug`、`folder-index`、`link-rewrite`、`proposal-edits`、`comment-anchors`、`settings-schema`、`excluded`、`i18n`（连同 `locales/`）、`scan-rules`、`snippet`、`note-search`、`image-density`。[tests/pure-modules.test.mjs](../tests/pure-modules.test.mjs) 沿 import 逐个检查它们；新增纯规则模块时加进其中的列表。

以下模块把规则和文件操作写在一起，暂不拆分：

| 模块                                                  | 纯规则的部分                                                                                                                 | 文件操作的部分                                      |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------- |
| `desktop/files.mjs`                                   | `unifyPlan` 为每篇笔记定名字、文件名和编号的规则（调用 `note-names.mjs`、`folder-index.mjs`）；`decode`／`encode` 的文本规则 | 授权、读写、备份、遍历文件夹、`unifyNames` 执行改名 |
| `desktop/note-moves.mjs`                              | 链接改写（`link-rewrite.mjs`）；按名字筛选可能受影响的笔记                                                                   | 遍历文件夹、写回笔记、备份、撤销记录                |
| `desktop/note-repair.mjs`                             | 找出断开的链接和目录条目、改写或去掉它们（`link-rewrite.mjs`、`folder-index.mjs`）                                           | 判断文件是否存在、新建笔记、写回、撤销记录          |
| `desktop/ai-store.mjs`                                | `isLapsed`、编号格式、标记文件名（SHA-256，用 `node:crypto`）、`renamedNote`（用 `node:path` 按平台解析路径）                | 锁、整文件写入后改名、列出与清理                    |
| `desktop/moved-path.mjs`、`desktop/rename-memory.mjs` | 移动后的路径对应                                                                                                             | 用 `node:path` 按平台比较路径；后者还记住最近的改名 |
| `desktop/link-index.mjs`                              | `parseNote`：从笔记文本取出链接、标题与锚点（用 `node:path` 解析目标）                                                       | 读笔记、监视笔记库、搜索                            |

### 设置的定义

[desktop/settings-schema.mjs](../desktop/settings-schema.mjs) 定义设置的默认值和读回时的规范化，不依赖 DOM 和 Electron；`src/settings.js` 只是转出它。分三类，互不混放：

- 用户设置（`DURABLE_SETTINGS`）：数据目录 `session.json` 的 `settings`，由页面随会话写入，读回时经 `normalizeSettings`：缺的取默认值，取值不认识的改回默认，数值限定范围，旧版本的值迁移（`typeface: "balanced"` 和原先的默认 `literata` 改为 `serif`，`touchpadScroll` 并入 `smoothScroll`，删去 `aiTarget`）。不认识的键原样保留；`sidebar`、`split`、`outline` 目前不做校验。主进程从中读取 `theme`、`language`、`searchExclude` 和 `aiLibraries`。
- 桌面偏好（`DESKTOP_PREFERENCES`）：个人资料目录的 `desktop-settings.json`，由主进程（`desktop/integration.mjs`）读写：`closeToTray`、`otherFormats`、`checkUpdates`，只有存为 `true` 时才算开启。开机启动由 Windows 记录，不在这里。
- 测试与实验开关（`FLAGS`）：环境变量 `FOLIO_DATA_DIR`、`FOLIO_PROFILE_DIR`、`FOLIO_LANG`、`FOLIO_TEST_INACTIVE`、`FOLIO_TEST_TRAY`、`FOLIO_NO_RELAUNCH`、`FOLIO_UPDATE_FEED`、`FOLIO_FONTS_FEED`、`FOLIO_CLAUDE`、`MARKLORE_INDEX`、`MARKLORE_RUN`，以及页面上的 `window.__folioIncremental`，都不保存。页面 `localStorage` 中的 `folio-language` 只是 `language` 的副本，供页面在读到会话之前使用。

两类保存的格式和规范化规则也写在 `tests/vectors/settings` 中。

### 持续集成

[.github/workflows/ci.yml](../.github/workflows/ci.yml) 在 `windows-latest` 上对每次推送到 `main` 和每个 PR 运行格式检查、单元测试、第三方声明一致性检查、构建和浏览器测试。原生套件较慢，只在手动触发（`workflow_dispatch` 勾选 native）时运行。另有 `mac` 任务生成未签名的 macOS dmg，见下文“macOS 构建”。

### 原生笔记库索引（Rust）

主进程的链接索引与全文搜索有 Rust 实现（`native/index`，napi-rs）：并行读入并解析笔记，结果与 JavaScript 实现（`desktop/link-index.mjs`、`desktop/note-search.mjs`）逐项相同。`desktop/native-index.mjs` 按平台查找 `native/index/marklore-index.<platform>-<arch>.node`（打包后在 `app.asar.unpacked` 中），找不到或加载失败时使用 JavaScript 实现；设置 `MARKLORE_INDEX=js` 可强制使用 JavaScript 实现。

- 构建：在 `native/index` 中运行 `cargo build --release`，把生成的动态库复制为上述文件名；`cargo test --no-default-features` 测试不含 Node 绑定的部分。
- [.github/workflows/native-index.yml](../.github/workflows/native-index.yml) 为 win32-x64、darwin-x64、darwin-arm64 构建并上传二进制，并运行 `tests/native-index.test.mjs`（没有二进制时该测试跳过）。
- 不装 Rust 时取用 CI 构建：`node tools/fetch-native-index.mjs [--ref <提交或分支>] [--target <platform-arch>]` 用 GitHub CLI 下载最近一次成功的 `Native index` 运行的产物到 `native/index/`。它取提交是 ref 本身、或是 ref 的祖先且此后工作流 `paths` 所列文件没有变化的运行，所以没改动索引的提交也能找到；本机平台的二进制会加载检查（`kind` 为 native、API 版本一致），并打印 sha256。`gh`、`git` 不在 PATH 上时用环境变量 `GH`、`GIT` 指定。
- 打包：`package.json` 的 `build.files` 只收入当前平台与架构的 `native/index/marklore-index.${platform}-${arch}.node`，`asarUnpack` 把它放到 `resources/app.asar.unpacked/native/index/`。没有二进制时照常打包，程序使用 JavaScript 实现。CI 的 `mac` 任务在打包前为 arm64 和 x64 各构建一个，每个 dmg 带自己架构的那个。
- 设置 → 后台与系统的底部注明当前使用的是原生索引还是 JavaScript 索引（`desktopStatus().index`）；`tests/native-backlinks.mjs` 检查包内有二进制时程序确实用它，反向链接和全文搜索照常返回。
- `node tools/bench-index.mjs <临时文件夹>` 生成合成笔记库（`tools/synthetic-library.mjs`）并计时。

具体版本执行了哪些测试，以 [VERIFICATION.md](../VERIFICATION.md) 为准。历史通过记录不代表后续提交已自动验证，也不代表所有个人笔记已通过人工验收。

## Windows 打包

```powershell
pnpm run notices
pnpm dist
```

`pnpm run notices` 生成第三方依赖声明；`pnpm dist` 构建前端并生成 Windows 目录包和安装包，分别输出为 `release/win-unpacked/` 和 `release/Marklore-Setup-vX.Y.Z-x64.exe`。安装包默认为当前用户安装（不需要管理员权限），可选安装目录；卸载时的注册清理见 `build/installer.nsh`。当前构建不做代码签名，也不自动发布到 GitHub Releases。

分发时保留整个目录，以及 Electron／Chromium 随附的许可文件。不要只复制 `Marklore.exe`。

打包时 [build/after-pack.cjs](../build/after-pack.cjs) 删去 Chromium 中 Marklore 用不到的部分：WebGPU 的着色器编译器（`dxcompiler.dll`、`dxil.dll`）和无 GPU 时的 Vulkan／软件 WebGL（`vk_swiftshader.dll`、`vk_swiftshader_icd.json`、`vulkan-1.dll`），共约 33 MB；同时删去开发时 Electron 写在 `node_modules/electron/dist` 里、会被复制进包的 `debug.log`（含本机路径）。页面有 GPU 时用 GPU 绘制，没有时用软件绘制，两者都不需要这些文件；图表用 canvas 2D。`tests/native-gpu.mjs` 以 `--disable-gpu` 启动打包后的程序，检查公式、表格和图表照常显示。安装包使用最高压缩（`compression: maximum`）。`Marklore.exe` 本身（约 235 MB）是 Chromium 与 Electron，无法再减。

验证打包后的程序：

```powershell
$env:FOLIO_TEST_EXE = (Resolve-Path ".\release\win-unpacked\Marklore.exe").Path
pnpm test:native
Remove-Item Env:FOLIO_TEST_EXE
```

## macOS 构建（试验）

CI 的 `mac` 任务在 `macos-latest` 上运行 `pnpm exec electron-builder --mac --publish never`，为 Apple 芯片（arm64）和 Intel（x64）各生成一个 dmg，作为工作流产物 `marklore-mac` 保留 14 天。在 Mac 上也可以本地运行同一命令。

- 只做临时签名（ad-hoc），未经 Apple 公证。第一次打开时 macOS 会拦截：先把 Marklore 拖进“应用程序”，再在“系统设置 → 隐私与安全性”中点“仍要打开”；也可以在终端运行 `xattr -dr com.apple.quarantine /Applications/Marklore.app`。
- 窗口保留系统的红绿灯按钮，嵌在工具栏左端；关闭窗口只是隐藏，程序留在程序坞里，用 ⌘Q 退出（未保存的笔记仍会先询问）。
- 文件关联来自 dmg 中的 Info.plist：`.md`/`.markdown` 由 Marklore 打开；`.diff`/`.patch` 只登记为备选，并且需要在设置里打开“其他格式”。
- Windows 专属的功能（托盘、开机启动、默认应用设置、便携模式）在 Mac 上不提供。原生测试套件目前只在 Windows 上运行。

### 应用内更新

`desktop/updater.mjs` 读取 `https://api.github.com/repos/Zhihua-Lee/marklore/releases/latest`，按固定的资产名下载：`Marklore-Setup-vX.Y.Z-x64.exe`（安装版）或 `Marklore-vX.Y.Z-win-x64.zip`（压缩包版，内含一个 `Marklore-vX.Y.Z-win-x64` 文件夹），并用 `SHA256SUMS-vX.Y.Z.txt` 校验。发布时这些名字不能变。

新版本与正在运行的程序使用同一个 Electron 时，两种版本都只下载应用文件 `Marklore-vX.Y.Z-app-electron-<Electron 版本>.zip`（约 3.5 MB，内含同名文件夹，只有 `resources/app.asar`、README、LICENSE 和第三方声明；包内有原生索引时还有 `resources/app.asar.unpacked/native/index/marklore-index.win32-x64.node`，见 `nativeAppFiles`），而不是约 100 MB 的完整包。文件名里的 Electron 版本决定能否使用：版本不同、发布中没有这个文件或程序目录不可写时，照旧下载完整包。发布时用 `node tools/app-update.mjs <win-unpacked> <输出目录> [版本]` 生成，Electron 版本取自包内的 `version` 文件，并把它加入 `SHA256SUMS-vX.Y.Z.txt`。下载在单独的会话中进行，默认会话仍拦截所有网络请求。

SHA256SUMS 与下载走同一条连接，能冒充 GitHub 的人可以一并替换，所以更新的安全取决于 TLS。Chrome 用 CRLSet 推送屏蔽出事的证书机构，Electron 收不到这些推送；更新会话因此自己拒绝经过这些机构的证书链（`distrusted`，用 `setCertificateVerifyProc`，其余照 Chromium 的验证结果）。目前是 eMudhra（2026-10，中间证书私钥可被猜出）。以后再有证书机构出事，把它加进 `distrusted` 并发布新版本。

校验通过后写入一个 PowerShell 辅助脚本并退出：脚本等旧进程结束，安装版运行 `Setup /S /currentuser --updated /D=<原目录>`，压缩包版用 `robocopy /E` 覆盖程序目录（不删除文件，便携 `data` 保留）；应用文件同样用 `robocopy` 覆盖，安装版随后把“应用和功能”中的版本改为新版本。然后重新启动 Marklore。加载中的原生索引二进制在 Windows 上被锁定，但只有主进程加载它（MCP 服务器不加载），辅助脚本等这个程序的进程结束后才复制，与 `app.asar` 相同，所以无需改名。更新包不带二进制时，原有的二进制保留；API 版本不符的二进制不会被加载，程序改用 JavaScript 实现。下次启动时读取 `pending.json` 报告结果并删除下载；下载里有 `app.asar`，Electron 的 `fs` 会把它当作归档读，所以删除用 `original-fs`。`FOLIO_UPDATE_FEED` 可把查询指向本地测试服务；`tests/native-update.mjs` 用它端到端测试：压缩包版先用完整包、再用应用文件更新，安装版（`tools/installer-check.ps1 -Newer`）先用新安装包、再用应用文件更新。包内有原生索引时，压缩包版先去掉它（如同之前的版本），检查完整包带来它、应用文件在它被加载过的程序退出后替换它，更新后的程序仍使用原生索引。

### 按需下载的字体

思源黑体、思源宋体、霞鹜文楷、Literata 和 Maple Mono CN 不随程序打包（`@fontsource-variable/noto-sans-sc`、`noto-serif-sc` 仍在依赖里，但不再进入构建）。它们是 GitHub 发布 `fonts-v1` 的资产，旁边是清单 `fonts.json`（文件名、大小、SHA-256、许可证、上游地址、版本）和 `SHA256SUMS`；`desktop/font-catalog.mjs` 记录同一组文件和哈希。用户选中某个字体或点“下载”时，主进程（`desktop/fonts.mjs`）经独立会话 `marklore-fonts` 先取清单，清单里的哈希必须与程序内记录一致，再逐个下载到数据文件夹 `fonts\` 里的 `.part` 临时文件，校验 SHA-256 与大小后改名；不符即删除并报告。中断的下载下次从头开始。`verified.json` 记下校验过的文件大小与时间，启动时不再重新计算哈希。页面经 `folio://app/user-fonts/<文件>` 读取已下载的字体并注册 `@font-face`（`src/user-fonts.js`；思源宋体按浓度逐档固定 `wght`，见 `src/reading-fonts.js`），未下载时字体栈落到系统字体。不经用户选择不会联网。设置里的系统字体列表由 `desktop/system-fonts.mjs` 读取字体目录中各文件的 name、cmap、OS/2、post 表得到，覆盖《通用规范汉字表》一级字 99% 以上才算中文字体。导出时 `desktop/font-subset.mjs` 只保留笔记用到的字形（连同 GSUB 可能替换出的字形和复合字形的部件），其余字形的轮廓与变体数据清空，字形编号不变。`FOLIO_FONTS_FEED` 把下载指向本地测试服务；`tests/native-fonts.mjs` 在设置 `FOLIO_FONTS_RELEASE`（一份发布文件所在的文件夹）时端到端测试下载、进度、校验、切换、取消、错误哈希、删除、导出和离线，未设置时跳过。许可证文本来自 `tools/fonts-v1/`，由 `pnpm notices` 写进第三方声明。

### 发布与清理本地产物

版本发布到 GitHub Releases（安装包、win-x64 zip、应用文件 zip、source zip、`SHA256SUMS-vX.Y.Z.txt`）后，本地只需保留最近几个版本：

```powershell
pnpm prune-releases            # 预览：列出将被清理的项目
pnpm prune-releases --apply    # 移到回收站
```

默认保留最近 3 个版本的 zip／校验文件（`--keep N`）和最近 1 个版本的解包目录（`--keep-dirs N`）。只处理带版本号的项目；`release/win-unpacked` 等无版本号的输出不会被改动。清空回收站后才释放磁盘空间。

`package.json` 当前只将 README、LICENSE 和第三方声明作为额外文件复制到发行目录，不包含本仓库的 `docs/`。发行包中的 README 保留了基本运行说明；完整指南需在仓库内阅读。

## 源码结构

### 架构总图

外框套内框表示“装在里面”；实线箭头是调用或数据流，虚线箭头表示谁调度、谁执行谁。

```mermaid
flowchart TB
  subgraph OS["操作系统（Windows / macOS）：进程、文件、显卡"]
    subgraph APP["Marklore 程序 = Electron（Chromium + Node.js）"]
      direction LR
      subgraph MAIN["主进程 ×1 · Node.js 环境，能读写文件"]
        direction TB
        M4["事件循环（Node.js 的 libuv）"]
        M3["V8 引擎：执行 JS"]
        M1["主进程代码 desktop/<br/>保存、监视笔记库、导出、更新"]
        M2["Rust 索引 native/index<br/>（napi-rs 编出的 .node；缺失时用 JS 索引）"]
        M4 -.->|排队调度| M3 -.->|执行| M1 -->|调用| M2
      end
      subgraph REND["渲染进程 ×每窗口 1 个 · 沙箱里的网页"]
        direction TB
        R4["事件循环（Chromium）"]
        R3["V8 引擎：执行 JS 和 WASM"]
        R1["页面代码 src/ 和库<br/>阅读：markdown-it、DOMPurify、KaTeX、highlight.js<br/>编辑：ProseMirror；源码：CodeMirror"]
        R2["Ondine（WASM）：图表"]
        R5["DOM 树：内存里的页面"]
        R6["Blink：样式 → 排版 → 绘制"]
        R4 -.->|排队调度| R3 -.->|执行| R1
        R1 -->|调用| R2
        R1 -->|生成 HTML、改 DOM| R5 --> R6
      end
      M1 <-->|IPC 消息（preload.cjs 的受控接口）| R1
    end
    MCP["MCP 服务器进程（每个 AI 会话 1 个）<br/>同一程序以 Node 模式运行 desktop/mcp.mjs"]
    GPU["显卡：合成画面"]
    R6 --> GPU
    MCP <-->|数据目录的 ai 文件夹| M1
  end
```

从笔记文件到屏幕：主进程读出 Markdown 文本，经 IPC 交给渲染进程；阅读模式由 markdown-it 生成 HTML，经 DOMPurify 清理后建成 DOM，编辑模式由 ProseMirror 把同一份文本读成文档树再建 DOM；此后的样式、排版、绘制由 Blink 完成，显卡合成画面。两个进程之间只能互发消息，不能直接调用对方的代码。

长笔记的开销主要在最后一段：元素越多，排版、绘制和命中测试越贵，而一个 KaTeX 公式是几十个元素。减少这部分开销的做法（公式按需排版、屏幕外的块跳过排版）见本节末尾关于长文的说明。

### 文件职责

| 路径                                                                                                   | 职责                                                                                                                                                   |
| ------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------ |
| [`desktop/main.mjs`](../desktop/main.mjs)、[`desktop/preload.cjs`](../desktop/preload.cjs)             | 窗口、隔离接口、文件监听与会话恢复。                                                                                                                   |
| [`desktop/settings-schema.mjs`](../desktop/settings-schema.mjs)                                        | 设置的默认值与读回时的规范化（`src/settings.js` 转出它），以及用户设置、桌面偏好和测试开关的区分，见上文“设置的定义”。                                 |
| [`desktop/files.mjs`](../desktop/files.mjs)                                                            | 文件授权、编码、版本校验、备份与目录操作。                                                                                                             |
| [`desktop/folder-index.mjs`](../desktop/folder-index.mjs)、[`src/library.js`](../src/library.js)       | 文件树：目录文件（`_目录.md`、`SUMMARY.md`）决定文件夹的顺序与子页，拖动改写其中的列表。                                                               |
| [`src/folder-index-view.js`](../src/folder-index-view.js)                                              | 目录文件在阅读、编辑模式下显示为页面目录；对列表的逐行修改在 `src/index-list.js`。                                                                     |
| [`desktop/integration.mjs`](../desktop/integration.mjs)                                                | Windows 系统集成。                                                                                                                                     |
| [`src/app.js`](../src/app.js)                                                                          | 文档状态、编辑器和交互协调。                                                                                                                           |
| [`src/markdown.js`](../src/markdown.js)、[`src/positions.js`](../src/positions.js)                     | Markdown／公式解析、HTML 清理、源码映射与阅读锚点。                                                                                                    |
| [`src/image-layout.js`](../src/image-layout.js)                                                        | 图片大小、对齐与并排的写法，读成段落与分栏块；编辑模式中的显示与操作在 `src/rich/image-layout.js`。                                                    |
| [`src/render-cache.js`](../src/render-cache.js)                                                        | 有界的近期预览 DOM 复用。                                                                                                                              |
| [`src/incremental-render.js`](../src/incremental-render.js)                                            | 改动正在显示的笔记时只重新渲染改动碰到的顶层块，不安全时退回整篇渲染。                                                                                 |
| [`src/tab-bar.js`](../src/tab-bar.js)、[`src/tab-groups.js`](../src/tab-groups.js)                     | 标签交互、排序与分组。                                                                                                                                 |
| [`src/editing.js`](../src/editing.js)                                                                  | 顶部格式工具栏：两种编辑方式共用，作用于正在输入的那一栏。                                                                                             |
| [`src/rich/`](../src/rich/)                                                                            | 编辑模式的编辑器（ProseMirror）：读写 Markdown、公式、链接、图片、折叠块、查找、工具栏动作。                                                           |
| [`src/memory-release.js`](../src/memory-release.js)                                                    | 繁重渲染结束、页面安静后请主进程回收内存。                                                                                                             |
| [`src/copy-source.js`](../src/copy-source.js)                                                          | 从阅读区复制对应的 Markdown 源码。                                                                                                                     |
| [`src/link-preview.js`](../src/link-preview.js)                                                        | 链接悬浮预览与异步状态管理。                                                                                                                           |
| [`src/export.js`](../src/export.js)、[`desktop/export.mjs`](../desktop/export.mjs)                     | 内容快照、离线资源嵌入和 PDF／HTML 导出。                                                                                                              |
| [`desktop/mcp.mjs`](../desktop/mcp.mjs)、[`desktop/mcp-server.mjs`](../desktop/mcp-server.mjs)         | MCP 服务器入口（stdio JSON-RPC）与数据目录定位。                                                                                                       |
| [`desktop/mcp-tools.mjs`](../desktop/mcp-tools.mjs)                                                    | MCP 工具：读取开放的笔记库、提议修改、读取并回复标记。                                                                                                 |
| [`desktop/ai-store.mjs`](../desktop/ai-store.mjs)、[`desktop/ai-bridge.mjs`](../desktop/ai-bridge.mjs) | 提议、标记、会话的存储（`ai` 文件夹）及主进程一侧；`desktop/ai-connect.mjs` 把服务器写进 Claude Code、Codex 的设置。                                   |
| [`src/proposals.js`](../src/proposals.js)、[`src/marks.js`](../src/marks.js)                           | 提议条、审阅与写入；给 AI 的标记、标记列表与发送。                                                                                                     |
| [`desktop/mcp-channel.mjs`](../desktop/mcp-channel.mjs)                                                | 服务器一侧的会话登记，以及向 Claude Code 推送审阅结果（channel 事件）；`desktop/ai-runs.mjs`、`desktop/claude-cli.mjs`：把标记交给后台的 Claude Code。 |
| [`tools/readme-media.mjs`](../tools/readme-media.mjs)                                                  | 用示例笔记库重新生成 README 截图与动图（需要构建与 ffmpeg）。                                                                                          |
| [`tests/`](../tests/)                                                                                  | 单元、浏览器与原生回归用例。                                                                                                                           |

渲染进程没有直接的 Node／文件系统访问权限，本地文件操作经过主进程的授权接口。新增渲染能力应保持 HTML 清理、图表限制和本地资源授权边界，不通过放开远程加载来解决展示问题。

MCP 服务器就是 Marklore 程序本身：AI 工具以 `ELECTRON_RUN_AS_NODE=1` 运行 `Marklore.exe <app.asar>/desktop/mcp.mjs`（`设置 → AI 助手` 的“连接”把它写进 Claude Code 的 `.claude.json`（`CLAUDE_CONFIG_DIR` 或用户目录）的 `mcpServers`、Codex 的 `config.toml`（`CODEX_HOME` 或 `~/.codex`）的 `[mcp_servers.marklore]`，并据此显示是否连到本程序：`desktop/ai-connect.mjs`），不开窗口、不取单实例锁，按与主进程相同的规则找到数据目录（`FOLIO_DATA_DIR`、便携版的 `data`、用户目录）。没有用 MCP SDK：协议只用到 `initialize`、`tools/list`、`tools/call`，手写的 JSON-RPC 省去一串依赖。服务器与应用通过数据目录的 `ai` 文件夹交换：`access.json` 由应用在会话保存时按 `settings.aiLibraries` 与当前笔记库写入，服务器每次调用都重读，路径检查（`mcp-tools.mjs` 的 `locate`）先解析真实路径再判断是否在开放的笔记库内，隐藏文件夹和不参与搜索的文件夹一律拒绝；提议每条一个文件，服务器只新建，应用只裁决；标记每篇笔记一个文件，应用新增、修改、删除，服务器在标记上记下回答它的提议或 AI 的回复，双方写入前取锁（锁目录，10 秒后视为失效）；回答标记的提议被接受时，应用删掉这些标记。`context.json` 是应用写下的“正在看什么”（开放给 AI 的笔记和选中的文字），供 `get_context` 读取。每个运行中的服务器在 `sessions` 里登记一个会话（AI 名称、工作目录、进程号、最近活动时间，每分钟一次心跳，结束时删除），设置页据此显示每个助手正在使用的会话数。后台运行（`ai-runs.mjs`）由应用以打印模式启动一次 Claude Code：只给 Marklore 的服务器（`--strict-mcp-config`，`MARKLORE_RUN` 让服务器只给它这次领取的标记）、不给内置工具（`--tools ""`）、不读用户设置和钩子（`--restricted`）、需要询问的权限一律拒绝（`--permission-mode dontAsk`）；`runs/<id>.json` 记录它领取的标记和结果，Marklore 关闭时中断的运行在下次启动时结束。服务器对 Claude Code 声明 `claude/channel` 能力，监视提议，在这个会话的提议被裁决时发出 `notifications/claude/channel`；Claude Code 只有用 `--dangerously-load-development-channels server:marklore` 启动时才接收，其他客户端从工具读取同样的状态。事件只说明发生了什么和去哪里读，不带笔记正文。服务器从不写笔记：接受修改时由页面把修改作为一次编辑应用到编辑器（可撤销），再走正常的保存与版本校验；新建笔记由主进程以 `wx` 写入。修改用“原文 → 新文”表示，原文须在笔记中恰好出现一次（`proposal-edits.mjs`），提议时与接受时各检查一次；标记按原文加前后各 32 字的上下文定位（`comment-anchors.mjs`）。`tests/native-ai.mjs` 用应用给出的命令启动真实服务器，走完一键连接、提议、接受、推送事件、标记（由当前笔记读到、以提议回答）、交给后台运行（`tests/fake-claude.mjs` 扮演 Claude Code），以及关闭访问。

阅读区（和源码栏旁的预览）里改动正在显示的笔记时，`src/incremental-render.js` 只重新解析、渲染改动碰到的顶层块：整篇渲染时 `renderMarkdown(…, { blocks: true })` 把顶层块逐个渲染并记下各自的源码范围和页面节点（随预览缓存的条目保存）；改动后从改动前一块（与前一块之间没有空行，或前一块是列表、引用、缩进代码、HTML 块、跨空行的公式块时再往前）开始逐块解析，直到某块在改动之后、恰好落在某个旧块的起点（平移改动长度）上，从那里起与改动前相同。新块替换旧块，后面的块只平移源码位置，已排好的公式不动；列表或表格只有部分条目变了时，原元素留在页面上，只换那些条目。改动落在一个列表或表格里时，先只做块级解析（`parseBlocks`，不解析行内文字），若这个列表（表格）重新解析后除改动碰到的条目（表格的正文行）外，其余条目的源码范围都与改动前相同（改动后的平移长度），就只把那几个条目解析行内、渲染、清理（`renderParts`）并换进页面，列表本身和其余条目不动（`planParts`）。条件：列表松紧不变（紧凑列表的段落不显示为 `<p>`）、类型与 `start` 的属性集合不变、是否含任务项不变；表格的表头和分隔行源码不变、未在页面上排序、换掉和换上的行里没有合并单元格；换的条目里没有标题、`<details>`，其中的 HTML 自身闭合；改动行之后的围栏状态（公式里的 `|` 按它判断）不变；焦点不在换掉的条目里。不满足时退回整块（再不行退回整篇）。原地改过的列表在缓存里记为“需要时按其源码单独渲染得出签名”（`render-cache.js` 的 `stale`），之后的整篇渲染仍可复用它。改动只影响阅读线以下的元素时不测量、不恢复阅读位置（`visibleAnchor` 的命中测试很贵）；换掉和换上的内容里没有 id、链接或反向链接标记时不刷新反向链接。平移位置时每块记下自己带位置的元素与属性，只改属性值；查找带位置的元素时不进入已排好的公式（`render-cache.js` 的 `mapped`、`positions.js` 的 `findPosition`）。以下情况退回整篇渲染（经 `render-cache.js` 的比对复用节点）：笔记有链接引用定义、脚注或不闭合的 HTML；改动碰到标题（分节、大纲、标题 id）、front matter 或 `<details>`；焦点在被替换的块里（保留输入法组字，见 `keepFocused`）；渲染设置变了；要重解析的源码超过 2 万字符且超过全文的 60%；提议预览中。`window.__folioIncremental = { verify: true }` 时每次渲染后都与同一文本的整篇渲染比对 DOM（忽略页面自己设的状态），`tests/ui/incremental-render.spec.js` 用随机编辑跑这一检查（其中一组集中在长列表和表格里，要求多数走条目／行级）；`tests/incremental-parts.test.mjs` 在 HTML 层面核对条目级渲染与整篇重解析一致。

长文相关改动需同时检查首次打开、编辑、切换模式／标签和阅读位置恢复。滚动路径上不要加非被动的 `wheel` 监听，也不要在滚动时逐次测量阅读锚点：渲染后的公式会让每次命中测试花费约 10 ms，直接造成滚轮卡顿（参见 `src/app.js` 中的滚动遮罩与 `src/table-layout.js` 的延迟锚点）。现有缓存减少重复工作，但首次解析仍有成本，不能仅凭小样本声称任意长文流畅。找阅读位置时也不要从笔记顶部逐块测量：查询跳过排版的块（`src/offscreen-blocks.js`）里的元素的位置会让它们全部排版，切换模式时曾因此花掉一秒多；`positions.js` 的 `firstBelow` 逐层二分查找阅读线所在的块，只测量路上的块，`findPosition` 用选择器查询而不是在脚本里遍历整篇的元素。切换模式时同一位置在第一帧前后各落一次，第二次在前一次的导航仍守着这个位置时直接返回。

编辑模式的编辑器（`src/rich/`，基于 ProseMirror）把笔记读成文档树，打字改的是这棵树，再写回 Markdown：没有改动的顶层块原样写回自己的源码；改动过的块把“改前”和“改后”两次写出的差异对齐到原源码上（Myers 对齐），并重新解析确认含义不变，否则整块重写。打出的符号先不加转义地拼进源码再重新解析（Typora 式输入），读出格式时整块换成解析结果。一篇笔记读入后若不能逐字节写回，编辑器不改它，改用源码栏。

公式、图表和原始 HTML 显示为整体；光标进入时在原处换成源码（公式块和原始块是一个特殊参数的代码块，行内公式是带标记的文字），离开后重新解析。长笔记里公式在接近屏幕时才排版，其余在空闲时补上；屏幕外的顶层块用 `content-visibility` 跳过排版，每个块都用 `contain-intrinsic-size: auto` 记住自己的高度，光标离开时不会跳动。列表也跳过，但要等笔记放进编辑器后排过一帧（`rich-lists-skip`），这样长列表跳过时用的是量过的高度而不是 3em；跳过会包含列表，条目的外边距不再穿过列表合并，所以顶层列表始终是独立的格式化上下文（`flow-root`），边缘上本来只会并进列表自身外边距的条目和段落外边距设为 0（与阅读区的 `style.css` 相同），有无光标、跳过与否高度都一样（`tests/ui/rich-skip.spec.js`）。

输入法组字（拼音尚未上屏）期间，编辑器的后台工作（排版公式、画图表）不改动页面：Windows 会把组字附近文字的变化通知输入法，搜狗拼音等因此提前结束组字。`src/composing.js` 记录是否在组字，从输入法接管的第一个键（keyCode 229）算起，而不是从 `compositionstart` 算起。阅读视图不接受输入，那里的后台工作不需要等待。
源码窗格（CodeMirror）只测量屏幕附近的行，其余按字数估算高度；自动换行的长行（中文尤甚）估算偏低 20–45%，滚动时滚动条会不断变短、跳动。`src/editor-heights.js` 在空闲时分片把整篇滚一遍并测量（用 CodeMirror 未公开的同步 `view.measure()`），每片结束前把屏幕顶部那一行放回原处；之后估算误差在 3% 以内。笔记大改或宽度变化后重新测量。

长笔记渲染（公式、表格，尤其是 Mermaid 图）会留下大量垃圾，Chromium 要到内存紧张时才回收。页面出现超过 100 ms 的长任务后安静 5 秒且没有输入时，渲染进程请求主进程回收（`releaseMemory`）；主进程只在渲染进程超过 200 MB、且距上次至少 1 分钟时，通过调试接口执行 `HeapProfiler.collectGarbage`（V8 的低内存回收，同时整理 Blink 的堆）。1800 行的示例笔记上约减少 85–95 MB，耗时约 0.2 s。

## 文档维护

README 保留项目定位、核心功能和快速开始；操作细节放入[使用指南](user-guide.md)，构建和测试流程放在本文，版本验证结果写入 [VERIFICATION.md](../VERIFICATION.md)。不要把每次界面微调和修复说明追加为 README 的功能清单。

文档只描述所在分支已具备的行为，不将未合并 PR 写成已发布功能；版本号和命令以 `package.json` 为准。更新后检查链接、标题锚点、命令和代码围栏，可使用：

```powershell
pnpm exec prettier --check README.md docs/user-guide.md docs/development.md
```

## 分发前检查

自有代码与文档采用 MIT 许可证，第三方组件仍受各自许可证约束。公开分发前需核对 [THIRD-PARTY-NOTICES.txt](../THIRD-PARTY-NOTICES.txt)、依赖、字体以及 Electron／Chromium 随包许可。

本项目独立实现，不包含 MDLook 的实现、资源或二进制。不得从其他查看器提取字体或资源纳入发行包。

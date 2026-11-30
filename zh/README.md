# Editor Text Toolkit

[English](../README.md) · **简体中文**

> 扩展市场页只显示英文版 README；扩展界面会跟随 VS Code 的显示语言切换为中文。

复制 `path:12-14` 形式的位置引用，转换大小写风格，按正则对齐各列，以纯文本模式打开大文件，比较文本，并使用已安装的 CLI 格式化文件。

[![VS Marketplace](https://vsmarketplacebadges.dev/version-short/HeavenSky.editor-text-toolkit.svg?label=VS%20Marketplace)](https://marketplace.visualstudio.com/items?itemName=HeavenSky.editor-text-toolkit)
[![Installs](https://vsmarketplacebadges.dev/installs-short/HeavenSky.editor-text-toolkit.svg)](https://marketplace.visualstudio.com/items?itemName=HeavenSky.editor-text-toolkit)
[![License](https://img.shields.io/badge/license-MIT-blue)](../LICENSE.txt)

如果你每天都要把代码位置贴进评审和聊天、改标识符写法、比对代码片段，这个扩展就是为你做的。不必为每件事各装一个扩展：一个选择器列出本扩展在编辑器里的全部动作，旁边标着当前生效的设置，不用记任何命令名。只在 macOS 的终端里预设 Cmd+U 和 Cmd+Y 两个快捷键；格式化 CLI 需要自行安装，扩展不收集遥测数据。

![选择器列出工具及当前生效的设置](../media/screenshots/commands.png)

## 快速开始

1. 执行 `code --install-extension HeavenSky.editor-text-toolkit`，或从 [VS Code 扩展市场](https://marketplace.visualstudio.com/items?itemName=HeavenSky.editor-text-toolkit)安装。
2. 按 `Ctrl+Shift+P`（macOS 上是 `Cmd+Shift+P`），执行 `文本工具箱: 显示全部命令`。
3. 先选工具，再选动作。用熟之后再给常用的动作[绑定快捷键](docs/commands-and-keybindings.md#带参数绑定快捷键)。

## 使用自己的 CLI 格式化文件

通过 `commonFormatter.list`，将已安装的格式化工具接入 VS Code 的 **格式化文档** 和保存时格式化流程。CLI 收到的是编辑器当前文本，包括尚未保存的修改。详见[使用已安装的 CLI 格式化文档](docs/common-formatter.md)。

## 分享精确的代码位置

`复制路径与行号` 把所有光标和选区合成一条引用，同事、issue 系统和 AI 助手都能据此找回确切的行。选中第 3–4、8、12–14 行时复制出：

```text
src/app.ts:3-4,8,12-14
```

路径可以是绝对路径、工作区相对路径、以 `~` 开头的路径，或只有文件名。详见[复制路径与行号](docs/copy-path.md)。

## 就地改写和对齐文本

`转换大小写风格...` 把选区或光标所在的词转换成 16 种风格之一；选区只有一行时，确认前会预览每种结果。

![转换大小写风格时预览每种风格的结果](../media/screenshots/change-case.png)

`按正则对齐` 按任意分隔符对齐选中的行，较短的行不会撑宽它够不到的列：

```text
# 对齐前                # 对齐后
const a = 1;            const a  = 1;
let bbbb = 22;          let bbbb = 22;
var cc = 333;           var cc   = 333;
```

详见[转换大小写风格](docs/change-case.md)与[按正则对齐](docs/align-by-regex.md)。

## 打开大日志不卡编辑器

如果存在旧版设置备份，纯文本模式会询问是保留当前值还是恢复保存的值。见[纯文本模式](./docs/plain-text-mode.md)。

纯文本模式把文件切换为 `plaintext`，并只对纯文本关闭语法高亮、minimap、折叠、悬停提示和自动补全。以纯文本模式打开大的 `.ts` 文件可以避免启动 TypeScript 扩展。退出模式会恢复语言，并保留你在此期间修改的编辑器设置。详见[以纯文本模式打开大文件](docs/plain-text-mode.md)。

## 不存文件也能比较两段文本

先标记一段选区，再拿它和另一段选区、剪贴板、可见编辑器或任意已打开的标签页比较。结果显示在 VS Code 自带的 diff 编辑器里，每一侧沿用来源文件的语言高亮。

![同一文件里的两段选区左右对比](../media/screenshots/diff.png)

归一化规则能屏蔽时间戳、制表符这类可预期的噪声；点一下就能把比较结果变成可编辑的副本。详见[比较两段文本](docs/compare.md)。

## 从终端输出直接打开路径

从终端打印的路径直接跳到对应的文件和行，VS Code 自带的链接检测把路径切错时也一样；相对路径按该终端的当前目录解析。选中路径后，按 Cmd+U（macOS），或在选区上右键选择 `将终端选中文本作为路径打开`：

```text
# 在终端里选中                  # 在编辑器里打开
src/app.ts:12:5                 src/app.ts，光标在第 12 行第 5 列
```

引号、括号和末尾标点会被去掉，`path(12,5)`、`#L12`、`~` 和 `file://` 写法也能识别。详见[把终端选中文本作为路径打开](docs/open-terminal-selection.md)。

## 不适用的场景

纯文本模式需要 VS Code 能将文件同步给扩展。对于特别大的文件，可在 VS Code 中点击 `仍然打开`（如果有），或使用 `less` 等分页查看器。要比较磁盘上的两个完整文件并保留 Git 集成，VS Code 内置的 `选择以进行比较` 就够了。

## 延伸阅读

[使用指南](docs/README.md)覆盖全部选项、限制和提示信息。命令与设置清单见扩展市场页的 **Feature Contributions** 标签页。各版本的变化见[更新日志](CHANGELOG.md)。

## 许可证

[MIT](../LICENSE.txt)。第三方声明见 [NOTICE.md](../NOTICE.md)。

# 以纯文本模式打开大文件

[English](../../docs/plain-text-mode.md) · **简体中文**

以纯文本模式阅读、搜索或编辑大文件，可以减少编辑器开销。文件须能由 VS Code 同步给扩展。

## 进入纯文本模式

从资源管理器进入最快，因为文件不会先按正常方式渲染一遍。下面几种方式都可以：

- 资源管理器右键 → `以纯文本模式打开`：一步完成打开与进入。支持多选，文件夹会被跳过。
- `文本工具箱: 切换纯文本模式`：作用于当前打开的文件。
- 大文件提示：打开不小于 `textToolkit.plainText.promptSizeMB` MB（默认 `2`）的文件时，会询问是否切换。选 `不再询问` 后会记住，可以在选择器的纯文本模式一项里重新启用。设为 `0` 则永不询问。
- VS Code 拒绝显示的文件：超过 `workbench.editorLargeFileConfirmation` MB 时，VS Code 会显示占位页。磁盘大小不超过 50 MiB 时，通知会提供纯文本模式。对于更大的文件，如果标签页有 `仍然打开` 按钮，可直接点击。两种通知共用 `不再询问` 选项和 `0` 设置。
- 自动进入：扩展名列在 `textToolkit.plainText.autoApplyExtensions` 里的文件（例如 `[".log", ".csv"]`）不经询问直接进入。

## 模式开启后会改变什么

文档语言变成 `plaintext`，该文件的分词、语义高亮和所有语言相关功能随之停止。状态栏出现 `纯文本` 项表示模式已开启；点它或再切换一次即可退出。

**从资源管理器命令打开时，语言扩展不会被唤醒。**VS Code 在打开某种语言的文件时就会激活对应的语言扩展，所以正常打开一个大 `.ts` 会启动 TypeScript 服务。扩展会临时往用户设置里加一条只匹配该文件的 `files.associations`，以 `plaintext` 打开文件后立即删掉这一条。你原本为同一路径模式写的条目保持原样。

扩展会在 `[plaintext]` 作用域下写入 29 项编辑器设置：打开自动换行，关闭 minimap、折叠、粘性滚动、括号着色、参考线、悬停提示、自动补全、CodeLens、链接和 Unicode 扫描等。这些设置限定在语言作用域内，代码文件不受影响。完整清单就是 `textToolkit.plainText.editorOverrides` 的默认值，在设置界面或 `settings.json` 中可见。

## 退出模式并还原

退出模式时，如果已知原语言，会直接恢复。打开时抑制了语言扩展激活的文件，由 VS Code 重新检测语言，必要时弹出语言选择器。同一设置作用域的文档跨窗口共享覆盖。最后一个文档退出模式或关闭时，仍和扩展写入值相同的设置会还原。你在模式期间修改的设置会保留最新值。

打开了文件夹时设置写入工作区设置，否则写入用户设置。扩展启动时，如果已没有活跃窗口使用崩溃会话遗留的编辑器设置覆盖，就会将其还原。临时的 `files.associations` 始终写入用户设置，不会为此改动仓库里的 `.vscode/settings.json`；窗口崩溃遗留的关联条目会在扩展下次启动时清理。

## 恢复旧版设置备份

如果提示旧版纯文本设置备份没有工作区标识，请打开最初启用模式的工作区，选择 `将备份恢复到此工作区`；不再需要原值时也可选择 `删除备份` 丢弃备份 —— 删除后备份中记录的原值随之丢失，若工作区设置里还残留覆盖值，需手动改回。扩展在备份被恢复、删除或关闭提示前会保留它，并在处理完成前暂停应用编辑器设置覆盖。备份尚未处理时，仍可切换文档语言。仅关闭提示只对当前窗口生效，备份处理完成前下个窗口仍会再次提示。

旧版用户设置备份会在扩展于未打开文件夹的窗口中启动时自动恢复。

## 无法加速的部分

这个模式省掉的是渲染和语言服务的开销，不改变 VS Code 加载文件的方式。整个文档仍在内存里，查找替换仍然扫描全文。几十 MB 的文件会明显变快，几百 MB 的文件则不会。

VS Code 还限制了能够同步给扩展的文本大小。文件超出这项限制，且 VS Code 也无法直接打开时，可以使用 `less` 等分页查看器。

## 调整覆盖项

三个设置控制本模式，`textToolkit.plainText.editorOverrides` 负责改覆盖表：

| 设置 id                                            | 作用                                                  |
| -------------------------------------------------- | ----------------------------------------------------- |
| `textToolkit.plainText.applyEditorSettings`        | 设为 `false` 时只切换语言，29 项覆盖一项都不写        |
| `textToolkit.plainText.disableLineNumbers`         | 设为 `true` 时模式开启期间同时隐藏行号                |
| `textToolkit.plainText.suppressLanguageActivation` | 设为 `false` 时资源管理器照常打开文件，之后再切换语言 |

`textToolkit.plainText.editorOverrides` 叠加在内置表之上，而不是替换它：

- 设置 id 配一个值：修改该项，例如 `"editor.minimap.enabled": true` 保留 minimap；
- 设置 id 配 `null`：移除该项，沿用你自己的全局设置；
- 其他任意 `editor.*` 设置 id：追加到表中。

```json
{
	"textToolkit.plainText.disableLineNumbers": true,
	"textToolkit.plainText.editorOverrides": {
		"editor.minimap.enabled": true,
		"editor.hover.enabled": null
	}
}
```

## 29 项内置覆盖

`textToolkit.plainText.editorOverrides` 的默认值就是完整表格 —— 在设置界面或 `settings.json` 里打开它，即可看到每一项及其内置值。修改方式同上：改某个值、把某项设为 `null`，或追加新的 `editor.*` 设置 id。

import * as vscode from "vscode";
import { PLAIN_TEXT_LANGUAGE_ID } from "./core";

export async function redetectLanguage(document: vscode.TextDocument): Promise<void> {
	const key = document.uri.toString();
	const stillActivePlainText = (): boolean => {
		const active = vscode.window.activeTextEditor?.document;
		return active?.uri.toString() === key && active.languageId === PLAIN_TEXT_LANGUAGE_ID;
	};

	if (!stillActivePlainText()) return;
	try {
		await vscode.commands.executeCommand("editor.detectLanguage");
	} catch {
		// 部分 VS Code 变体没有提供自动检测命令, 仍可使用内置语言选择器.
	}
	if (stillActivePlainText()) {
		await vscode.commands.executeCommand("workbench.action.editor.changeLanguageMode");
	}
}

import { toFieldCenter } from "../../../src/core/io/fieldFrame";
import { markOnly } from "../../../src/core/io/fieldFrameFiles";
import type { ProjectFolderImportFile } from "../../../src/core/io/projectFolder";

export function stated(content: unknown): unknown {
  return toFieldCenter([{ name: "fixture", content }], markOnly)[0]?.content;
}

export function statedFiles(
  files: readonly ProjectFolderImportFile[],
): ProjectFolderImportFile[] {
  return files.map((file) => ({
    name: file.name,
    webkitRelativePath: file.webkitRelativePath,
    text: async () => statedText(await file.text()),
  }));
}

export function statedText(text: string): string {
  try {
    const content = JSON.parse(text) as unknown;
    const marked = stated(content);
    return JSON.stringify(marked) === JSON.stringify(content)
      ? text
      : JSON.stringify(marked);
  } catch {
    return text;
  }
}

import { renewAutoVelocitySignatures } from "../constraints/autoVelocityApply";
import type { Project } from "../model/project";
import { stringifyBLineJson } from "./blineJson";
import {
  toFieldCenter,
  type FieldDocument,
  type FieldFrameAnswer,
} from "./fieldFrame";
import type { ProjectTextFile } from "./projectFiles";

export const markOnly: FieldFrameAnswer = { frame: "field-center" };

export function readableDocuments(
  files: readonly ProjectTextFile[],
): FieldDocument[] {
  return files.flatMap(({ relativePath, text }) => {
    const content = parseOrUndefined(text);
    return content === undefined ? [] : [{ name: relativePath, content }];
  });
}

export function isReadable(text: string): boolean {
  return parseOrUndefined(text) !== undefined;
}

export function convertTextFiles(
  files: readonly ProjectTextFile[],
  answer: FieldFrameAnswer,
): ProjectTextFile[] {
  return files.map((file) => {
    const content = parseOrUndefined(file.text);
    if (content === undefined) return file;
    const [converted] = toFieldCenter(
      [{ name: file.relativePath, content }],
      answer,
    );
    return JSON.stringify(converted?.content) === JSON.stringify(content)
      ? file
      : {
          ...file,
          text: writeDocument(file.relativePath, converted?.content),
        };
  });
}

export async function openInFieldCenter(
  documents: readonly FieldDocument[],
  answer: FieldFrameAnswer,
  open: (documents: readonly FieldDocument[]) => Promise<Project>,
): Promise<Project> {
  const project = await open(toFieldCenter(documents, answer));
  if (answer.frame === "field-center") return project;
  return withCurrentLimitSignatures(
    project,
    await open(toFieldCenter(documents, markOnly)),
  );
}

export function withCurrentLimitSignatures(
  project: Project,
  original: Project,
): Project {
  return {
    ...project,
    paths: project.paths.map((path, index) => {
      const source = original.paths[index];
      return source
        ? {
            ...path,
            path: renewAutoVelocitySignatures(
              path.path,
              source.path,
              project.config,
            ),
          }
        : path;
    }),
  };
}

function writeDocument(relativePath: string, content: unknown): string {
  return /(^|\/)paths\/[^/]+\.json$/i.test(relativePath)
    ? stringifyBLineJson(content)
    : `${JSON.stringify(content, null, 2)}\n`;
}

function parseOrUndefined(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

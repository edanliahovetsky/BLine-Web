import type { ShellKind } from "../env/capabilities";

interface AppDetails {
  releaseName: string;
  version: string;
  shell: ShellKind;
  userAgent: string;
}

export function createBugReportUrl(app: AppDetails): string {
  return createIssueUrl(
    `[${app.version}] `,
    `### What happened?\n\nDescribe the problem and what you expected.\n\n### Steps to reproduce\n\n1. \n2. \n3. \n\n### Screenshots or files (optional)\n\nAttach anything that helps explain the problem.\n\n`,
    app,
  );
}

export function createLabsFeedbackUrl(
  featureName: string,
  app: AppDetails,
): string {
  return createIssueUrl(
    `[Labs: ${featureName}] `,
    `### What do you think of ${featureName}?\n\nWhat works, what gets in the way, and what is missing?\n\n### Screenshots or files (optional)\n\nAttach anything that helps explain it.\n\n`,
    app,
  );
}

function createIssueUrl(title: string, body: string, app: AppDetails): string {
  const url = new URL(
    "https://github.com/edanliahovetsky/BLine-Web/issues/new",
  );
  url.searchParams.set("title", title);
  url.searchParams.set(
    "body",
    `${body}### App details\n\n- Release: ${app.releaseName}\n- Version: ${app.version}\n- App: ${app.shell === "tauri" ? "Desktop" : "Browser"}\n- Browser / system: ${app.userAgent}\n`,
  );
  return url.toString();
}

export async function openDesktopBugReport(url: string): Promise<void> {
  const { openUrl } = await import("@tauri-apps/plugin-opener");
  await openUrl(url);
}

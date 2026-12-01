import type { JSX } from "nsh";
import { jsonCodeViewer } from "./JsonCodeViewer";

export interface CodeViewer {
  foldInline: boolean;
  render: (props: { code: string }) => JSX.Element;
}

const viewers = new Map<string, CodeViewer>([["json", jsonCodeViewer]]);

export function codeViewer(language: string | null): CodeViewer | undefined {
  return viewers.get(language?.trim().toLowerCase() ?? "");
}

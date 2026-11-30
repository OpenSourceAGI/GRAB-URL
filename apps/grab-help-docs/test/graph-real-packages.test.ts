/**
 * Runs the docs app's own scan over this repo's packages (the same scan the
 * code-graph page does at build time) and checks the chart with Mermaid's parser.
 */
import path from "node:path";
import mermaid from "mermaid";
import { beforeAll, describe, expect, it } from "vitest";
import { generateFileTree, type FileTreeNode } from "@/lib/fumadocs/code-graph";
import {
  buildChart,
  MERMAID_MAX_TEXT_SIZE,
  type FileInfo,
  type GraphDisplayOptions,
} from "@/components/fumadocs/codegraph/dependency-graph-shared";
import { colorBoundaryLabels } from "@/components/fumadocs/codegraph/pan-zoom-controller";

function collectFiles(nodes: FileTreeNode[], out: FileInfo[] = []): FileInfo[] {
  for (const node of nodes) {
    if (node.type === "file") {
      out.push({
        path: node.path,
        name: node.name,
        id: node.path.replace(/[^a-zA-Z0-9]/g, "_"),
        pkg: node.path.includes("/") ? node.path.split("/")[0] : "root",
        description: node.description,
        analysis: node.analysis,
      });
    }
    if (node.children) collectFiles(node.children, out);
  }
  return out;
}

const scan = (dir: string) =>
  collectFiles(generateFileTree(path.resolve(__dirname, dir), {}, new Set(["bun.lock"]), false));

const on: GraphDisplayOptions = {
  showNpmImports: true,
  showTypes: true,
  showPrivateFunctions: true,
  showExportedFunctions: true,
};
const off: GraphDisplayOptions = {
  showNpmImports: false,
  showTypes: false,
  showPrivateFunctions: false,
  showExportedFunctions: false,
};

beforeAll(() => {
  mermaid.initialize({ startOnLoad: false, maxTextSize: MERMAID_MAX_TEXT_SIZE, suppressErrorRendering: true });
});

describe.each([
  ["api2client", "../../../packages/api2client"],
  ["every package (the code-graph docs page)", "../../../packages"],
])("real scan of %s", (_, dir) => {
  const files = scan(dir);

  it("finds files", () => {
    expect(files.length).toBeGreaterThan(5);
  });

  it.each([
    ["default", off],
    ["everything", on],
  ])("chart parses with Mermaid (%s)", async (_label, options) => {
    const chart = buildChart(files, options);
    expect(chart.length).toBeLessThan(MERMAID_MAX_TEXT_SIZE);
    expect(chart).not.toContain("UpdateBoundaryStyle");
    await expect(mermaid.parse(chart)).resolves.toBeTruthy();
  });
});

describe("colorBoundaryLabels", () => {
  it("gives C4 boundary titles their border colour", () => {
    const el = document.createElement("div");
    el.innerHTML =
      '<svg><g><rect stroke="#0284c7" stroke-dasharray="7.0,7.0"></rect>' +
      '<text fill="#444444">api2client</text><text fill="#444444">[CONTAINER]</text></g>' +
      '<g><rect></rect><text fill="#444444">other</text></g></svg>';
    colorBoundaryLabels(el);
    const fills = [...el.querySelectorAll("text")].map((t) => t.getAttribute("fill"));
    expect(fills).toEqual(["#0284c7", "#0284c7", "#444444"]);
  });
});

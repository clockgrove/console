// The console's dependency rule (AGENTS.md): it talks to the engine only through @clockgrove/client,
// @clockgrove/contracts and the protocol. The app's source imports nothing else from the engine, and
// beside React nothing else at all. A test may import the pinned engine's world harness from
// .clockgrove/ only while clockgrove/clockgrove#666 is open, and each such import says so in a
// comment. Run by `pnpm check`.
import { readdir, readFile } from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const app = path.join(root, "apps/console/src");
const APP_PACKAGES = new Set([
  "@clockgrove/client",
  "@clockgrove/contracts",
  "react",
  "react-dom/client",
]);
const TEMPORARY = "TEMPORARY until clockgrove/clockgrove#666";
const SOURCE = /\.(?:[cm]?[jt]s|tsx)$/u;

async function files(directory) {
  const entries = await readdir(directory, { withFileTypes: true, recursive: true });
  return entries
    .filter((entry) => entry.isFile() && SOURCE.test(entry.name))
    .map((entry) => path.join(entry.parentPath, entry.name));
}

/** Every static import or re-export of a file, with the comments written just before it. */
function imports(file, source) {
  const ast = ts.createSourceFile(file, source, ts.ScriptTarget.Latest, true);
  const found = [];
  const visit = (node) => {
    if (
      (ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) &&
      node.moduleSpecifier !== undefined &&
      ts.isStringLiteral(node.moduleSpecifier)
    ) {
      const comments = (ts.getLeadingCommentRanges(source, node.getFullStart()) ?? []).map(
        (range) => source.slice(range.pos, range.end),
      );
      found.push({ specifier: node.moduleSpecifier.text, comments });
    }
    if (ts.isCallExpression(node) && node.expression.kind === ts.SyntaxKind.ImportKeyword)
      found.push({ specifier: node.arguments[0]?.getText(ast) ?? "", comments: [], dynamic: true });
    ts.forEachChild(node, visit);
  };
  visit(ast);
  return found;
}

const problems = [];
for (const file of await files(app)) {
  for (const { specifier, dynamic } of imports(file, await readFile(file, "utf8"))) {
    const relative = specifier.startsWith(".");
    const inside =
      relative && !path.relative(app, path.resolve(path.dirname(file), specifier)).startsWith("..");
    if (dynamic || !(inside || APP_PACKAGES.has(specifier)))
      problems.push(`${path.relative(root, file)}: imports ${specifier}`);
  }
}
for (const directory of ["tests", "apps/console/test"])
  for (const file of await files(path.join(root, directory))) {
    for (const { specifier, comments } of imports(file, await readFile(file, "utf8"))) {
      const engine = /^@clockgrove\/(?!client$|contracts$)/u.test(specifier);
      const checkout =
        specifier.startsWith(".") &&
        path
          .relative(root, path.resolve(path.dirname(file), specifier))
          .split(path.sep)
          .includes(".clockgrove");
      if ((engine || checkout) && !comments.some((comment) => comment.includes(TEMPORARY)))
        problems.push(`${path.relative(root, file)}: imports ${specifier} without "${TEMPORARY}"`);
    }
  }
if (problems.length > 0) {
  process.stderr.write(`Dependency boundary broken:\n${problems.join("\n")}\n`);
  process.exit(1);
}

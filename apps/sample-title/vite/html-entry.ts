import type { Plugin } from "vite";

/**
 * 素の index.html はダブルクリックで直近の build を起動する。Vite は dev / build ともに
 * TypeScript から開始し、手元に残っている dist の有無や内容には依存しない。
 */
export function sampleTitleEntryPlugin(title: string): Plugin {
  if (!title.trim()) {
    throw new Error("A game title is required");
  }
  const escaped = title.replaceAll("&", "&amp;").replaceAll("<", "&lt;").replaceAll(">", "&gt;");
  return {
    name: "sample-title-entry",
    transformIndexHtml: {
      order: "pre",
      handler(html) {
        const launcher = /<script\b[^>]*\bsrc="\.\/dist\/game\.js"[^>]*><\/script>/;
        if (!launcher.test(html)) {
          throw new Error("Missing sample title launcher in index.html");
        }
        return html.replace(launcher, '<script type="module" src="/src/main.ts"></script>')
          .replace(/<title>[^<]*<\/title>/, () => `<title>${escaped}</title>`);
      },
    },
  };
}

/** file: では別ファイルの ES module や crossorigin 付きの script がブロックされる。 */
export function fileLaunchPlugin(): Plugin {
  return {
    name: "sample-title-file-launch",
    apply: (_, env) => env.command === "build" && env.mode === "production",
    config() {
      return {
        base: "./",
        build: {
          rolldownOptions: { output: { format: "iife", codeSplitting: false, entryFileNames: "game.js" } },
        },
      };
    },
    transformIndexHtml(html) {
      const moduleTag = /<script\b[^>]*\bsrc="\.\/game\.js"[^>]*><\/script>/;
      if (!moduleTag.test(html)) {
        throw new Error("Expected one production entry for the sample title");
      }
      return html.replace(moduleTag, `<script defer src="./game.js" onerror="document.getElementById('build-help').hidden = false"></script>`);
    },
  };
}

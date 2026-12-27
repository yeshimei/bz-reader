import esbuild from "esbuild";
import fs from "fs";
import { createRequire } from "module";
import path from "path";
import { cssProblems } from "./scripts/css-balance.mjs";
import { bundleProblems } from "./scripts/check-bundle.mjs";

// 只出一个包：完整功能版（等价于原来的 pro）。
// 功能是否可用由激活码在运行期判定（can() → entitlement().unlocked），
// 不再有「基础版把高级模块换成空实现」这条线——两个包曾经导致
// 「授权有效但高级功能全不可用」，因为用户装到了 base 包。
const args = process.argv.slice(2);
const mode = args.includes("production") ? "production" : args.includes("once") ? "once" : "watch";
const prod = mode === "production";
const TARGETS = ["pro"];

/**
 * 产物直出 vault 插件目录（安装即用）。
 *
 * 缺省只落「测试库」——开发时用可造数据的库，别把半成品推给真实库。
 * `BZ_READER_VAULT` 取值：
 *   · `all` / `test` / `main` —— 关键字，分别对应下面两处（缺省 test）
 *   · 完整插件目录路径 —— 原样使用，多个用 `;` 分隔
 * 部署（而不是 once）要三处齐全，用 `all`；worktree 里验产物就指一个不存在的目录。
 *
 * 2026-11-09：测试库从 `E:/Obsidian/测试` 换成 `E:/Obsidian/bz reader`。
 * 2026-11-29：作者更正——bz-reader 测试库仍是 `E:/Obsidian/bz reader`；此前
 * 误写成 `E:/Obsidian/bz review`（那是 bz-review 插件的测试库），现已改回。
 * 2026-12-01：三个测试库从 E:/Obsidian/ 搬到 D:/ob/，测试库改成 D:/ob/bz reader。
 */
const VAULTS = {
  test: "D:/ob/bz reader/.obsidian/plugins/bz-reader",
  main: "D:/ob/叫我包仔/.obsidian/plugins/bz-reader",
};
const VAULT_PLUGIN_DIRS = (() => {
  const raw = (process.env.BZ_READER_VAULT || "test").trim();
  if (raw === "all") return [VAULTS.test, VAULTS.main];
  return raw
    .split(";")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => VAULTS[entry] ?? entry);
})();
const ACTIVE = "pro";

/**
 * 开发构建：非 production，且产物**只**落到测试库时为 true。
 *
 * 只有这时才注入 `__BZ_DEV__`，测试库里多两条「切基础版 / 高级版」命令。
 * production 永远 false——部署到测试库的正式包不带开发命令。
 * 判据要求「恰好一个目录」，`BZ_READER_VAULT='all'` 跑 `once` 时真实库就不会
 * 跟着拿到一份带开发命令的包。
 */
const DEV =
  !prod &&
  VAULT_PLUGIN_DIRS.length === 1 &&
  path.resolve(VAULT_PLUGIN_DIRS[0]) === path.resolve(VAULTS.test);

/**
 * 仓库根 = 这个脚本所在的目录，**不看 cwd**。
 *
 * 以前一律用 `process.cwd()`：从别的目录调用时，产物里的分界注释会变成
 * `../bz-reader/src/…`，同一份源码在两个平台 / 两种调用方式下拼出的
 * styles.css 字节不同，Release 资产与 CI 构建的 attestation 就对不上
 * （同 LF、同路径分隔符那两条）。构建本来就该在仓库根跑，钉死更省心。
 */
const ROOT = import.meta.dirname;

const DIST = path.join(ROOT, "dist");

/* 版本号只有一个来源：manifest.json。构建时再拼上时间戳，
   真机角标/日志里读到的就是「这一包到底是哪次构建」，不用手改常量。
   **发布构建必须是确定性的**（Obsidian 审核会用自己的构建核对产物，时间戳会让
   每次构建的 main.js 都不同，永远对不上）：默认只用版本号；要打临时构建标记
   就显式给 BZ_BUILD_TAG，不设就不含时间。 */
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, "manifest.json"), "utf8"));
const BUILD_TAG = process.env.BZ_BUILD_TAG || MANIFEST.version;

/**
 * 样式组合：设计令牌 + 域样式 + 壳层，产物里不留 @import（Obsidian 只加载一个 styles.css）。
 * 壳层（src/shell/styles）是原型 1:1 移植，全部选择器限定在 .bzs-shell 内，
 * 放在最后，确保不被旧域样式意外覆盖。
 */
/* mobile.css 必须排在最后：它是覆盖层，同特异性靠顺序取胜。
   changelog.css / support.css 是独立弹窗（挂 body、选择器全以 .bzs- 开头，
   不被加壳前缀），放在 mobile.css 之前，让手机的覆盖层仍然最后生效。
   support.css 排在 changelog.css 之后：两者各自只碰自己的 .bzs-sup-* /
   .bzs-chgn-* 类，顺序只为读起来顺。 */
const SHELL_STYLES = ["tokens.css", "common.css", "book-menu.css", "study.css", "sidebar.css", "reader.css", "overlay.css", "changelog.css", "changelog-roadmap.css", "support.css", "announcement.css", "update.css", "mobile.css", "eink.css"];

/**
 * 给壳层样式加作用域前缀。
 *
 * 为什么需要：壳层沿用了 `bzr-` 前缀（为了避开 Obsidian 自己的类名），
 * 但 `bzr-` 早就是本插件的既有命名空间——旧统计面板里也有 `.bzr-heat`、
 * `.bzr-btn`、`.bzr-qcard`。两套同名规则一撞，后者（旧域样式，写在更前面
 * 但特异性相同、又带 background）就把壳层的样子盖了：热力图变成一块白底
 * 就是这条。
 *
 * 解法不是改名（那要动 3000 行 CSS 加全部模板字符串），而是把壳层的每条
 * 选择器限定在 `.bzs-shell` 下：特异性从 (0,1,0) 升到 (0,2,0)，同名也赢，
 * 而且顺带保证样式绝不外泄到宿主。
 *
 * 三种行必须原样放过：
 *   · 已带 .bzs-shell 的（tokens.css 里全是，幂等）
 *   · 宿主选择器（.workspace-leaf-content[…] 这两条是故意写宿主的）
 *   · @keyframes 的帧（`0%` / `from` / `to`）
 */
function scopeShellStyles(css) {
  return css
    .split("\n")
    .map((line) => {
      const brace = line.indexOf("{");
      if (brace < 0) return line;
      const head = line.slice(0, brace);
      const tail = line.slice(brace);
      const trimmed = head.trim();
      if (!trimmed || trimmed.startsWith("/*") || trimmed.startsWith("@")) return line;
      const parts = head.split(",").map((raw) => {
        const s = raw.trim();
        if (!s) return raw;
        if (s.startsWith(".bzs-shell")) return raw;
        if (s.startsWith(".workspace-leaf-content")) return raw;
        // 尺度变量挂在 :root（有一批旧域样式的元素不在 .bzs-shell 里），
        // 加前缀就变成「.bzs-shell :root」，永远匹配不上
        if (s.startsWith(":root")) return raw;
        /**
         * `body.theme-dark …` / `body.theme-light …` 也不能加前缀。
         *
         * 它们本来就写成「body 上的主题类 + 后代」，加了前缀变成
         * `.bzs-shell body.theme-dark …`——body 是 .bzs-shell 的祖先，
         * 不是后代，这十来个深色规则因此**全部失效**：深色下强调色、
         * 划词条、工具条还是浅色那份，浅色下胶囊又变成深色。
         */
        if (s.startsWith("body.")) return raw;
        if (/^(\d|from$|to$)/.test(s)) return raw;
        /**
         * `.bzs-` 开头的选择器已经是本插件专属命名空间，不再套 `.bzs-shell `。
         *
         * 这一条是踩出来的：根元素本身就同时带 `bzs-shell` 与 `bzs-reader`，
         * 一旦改写成 `.bzs-shell .bzs-reader`（后代），根元素自己就匹配不上了——
         * 表现是 `.bzs-reader{position:relative}` 失效，悬浮工具条按最近的
         * 定位祖先飞到 tab 栏上去了。弹层根 `.bzs-shell.bzs-overlay-root` 同理。
         *
         * 只给裸元素选择器（input / select / textarea / .dot 之类）加作用域，
         * 那才是真会和宿主撞的地方。
         */
        if (s.startsWith(".bzs-")) return raw;
        return `.bzs-shell ${s}`;
      });
      return parts.join(",") + tail;
    })
    .join("\n");
}

function buildStyles() {
  /* 换行统一成 LF 再拼：Windows 检出是 CRLF、CI（Linux）是 LF，
     不归一的话同一份源码在两边拼出的 styles.css 字节不同，
     Release 资产与 CI 构建的 attestation 就对不上（2026-11-09）。 */
  const readCss = (p) => fs.readFileSync(p, "utf8").replace(/\r\n?/g, "\n");

  /* 路径分隔符统一成 `/`：Windows 的 `\` 会让同一份源码在两个平台拼出不同的
     styles.css 字节，Release 资产与 CI 构建的 attestation 就对不上（同 LF 那条）。
     缓存一次：同一个文件在「报错」与「分界注释」两处都要用到这个相对路径。 */
  const relCache = new Map();
  const relOf = (p) => {
    let rel = relCache.get(p);
    if (rel === undefined) {
      rel = path.relative(ROOT, p).split(path.sep).join("/");
      relCache.set(p, rel);
    }
    return rel;
  };

  /**
   * 拼接前先给全部源样式做一次体检。
   *
   * 为什么逐文件、且必须在拼接前：漏掉的 `{` 会被后面文件的 `}` 抵消，
   * 拼接后的全局计数看起来是平衡的——2026-12-01 的事故就是这么漏过的
   * （overlay.css 少一个 `}`，浏览器把后面 29% 的规则当成嵌套吞掉，
   * overlay 后半 + changelog + support + update + 整份 mobile.css 一起失效）。
   *
   * 浏览器不会为此报错，esbuild 的 CSS 解析器也容错，所以只能在这里挡：
   * 宁可让构建失败，也不要产出一份「只加载了一半」的样式表。
   */
  const sources = [
    path.join(ROOT, "src/core/ui/tokens.css"),
    path.join(ROOT, "src/styles.css"),
    path.join(ROOT, "src/core/ui/confirm.css"),
    ...SHELL_STYLES.map((f) => path.join(ROOT, "src/shell/styles", f)),
  ].filter((p) => fs.existsSync(p));

  const textOf = new Map(sources.map((p) => [p, readCss(p)]));
  const problems = cssProblems(sources.map((p) => ({ file: relOf(p), css: textOf.get(p) })));
  if (problems.length) {
    for (const p of problems) console.error(`[css] ${p.file}：${p.message}`);
    throw new Error("样式表花括号不配对，构建中止");
  }

  /* 拼进去的每个文件留一行分界：392KB 的产物出问题时，看注释就知道是哪一段，
     不用拿行号反查源码。它排在文件自己的注释之前，不影响任何规则。 */
  const markFile = (p, css) => `/* ===== ${relOf(p)} ===== */\n${css}`;

  const legacy = [
    path.join(ROOT, "src/core/ui/tokens.css"),
    path.join(ROOT, "src/styles.css"),
    path.join(ROOT, "src/core/ui/confirm.css"),
  ]
    .filter((p) => textOf.has(p))
    .map((p) => markFile(p, textOf.get(p)));

  const shell = SHELL_STYLES.map((f) => path.join(ROOT, "src/shell/styles", f))
    .filter((p) => textOf.has(p))
    .map((p) => markFile(p, scopeShellStyles(textOf.get(p))));

  const css = [...legacy, ...shell].join("\n\n");
  fs.writeFileSync(path.join(ROOT, "styles.css"), css, "utf8");
  return css;
}

/* 只有一个包：完整功能版。以前这里的「base 构建把高级模块换成空实现」
   （PRO_ONLY_STUBS / stubProModules）已经随双包一起撤掉；留着只会让下一个人
   以为还有两条产线。能力门控在运行期由激活码决定（data/entitlement.ts）。 */

const contexts = [];

/**
 * `?raw` 文本内联（与 Vite 的 `?raw` 同义）。
 *
 * esbuild 原生不支持查询串后缀：PDF 的 worker 源码要靠
 * `import src from 'pdfjs-dist/build/pdf.worker.min.mjs?raw'` 打进 main.js
 * （社区商店只下发三件套，不能带额外脚本文件；运行时用它拼 blob Worker）。
 */
const rawTextPlugin = {
  name: "raw-text",
  setup(build) {
    const requireFromRoot = createRequire(path.join(ROOT, "package.json"));
    build.onResolve({ filter: /\?raw$/ }, (args) => {
      const clean = args.path.replace(/\?raw$/, "");
      /* 裸包名（如 pdfjs-dist/build/pdf.worker.min.mjs?raw）要按 node_modules
         解析，不能直接拼 ROOT——worktree 的 node_modules 是指向主仓的 junction */
      if (!path.isAbsolute(clean)) {
        try {
          return { path: requireFromRoot.resolve(clean), namespace: "raw-text" };
        } catch {
          /* 不是包名就按仓内相对路径找 */
        }
      }
      return {
        path: path.isAbsolute(clean) ? clean : path.join(ROOT, clean),
        namespace: "raw-text",
      };
    });
    build.onLoad({ filter: /.*/, namespace: "raw-text" }, (args) => ({
      contents: fs.readFileSync(args.path, "utf8"),
      loader: "text",
    }));
  },
};

/* 社区目录预审的两条红线在发布构建（production）就拦住：main.js ≤ 5 MB、不出现 Node.js fs 访问。
   拦不住就直接让本次构建失败，不把带警告的包同步到 vault / 仓库根。 */
function bundleGuardPlugin(outfile) {
  return {
    name: "bundle-guard",
    setup(build) {
      build.onEnd((result) => {
        if (result.errors.length || !fs.existsSync(outfile)) return;
        const bytes = fs.statSync(outfile).size;
        const text = fs.readFileSync(outfile, "utf8");
        const problems = bundleProblems(bytes, text);
        if (!problems.length) return;
        for (const p of problems) console.error(`✗ [bundle-guard] ${p}`);
        throw new Error(`main.js 未过社区产物闸：${problems.join("；")}`);
      });
    },
  };
}

for (const target of TARGETS) {
  const outDir = path.join(DIST, target);
  fs.mkdirSync(outDir, { recursive: true });
  const outfile = path.join(outDir, "main.js");

  const ctx = await esbuild.context({
    /* 入口也用 ROOT 拼：相对路径按 cwd 解析，从别的目录调用会直接
       「Could not resolve」——既然所有产物路径都已经钉在脚本目录上，
       这一处不钉就等于要求必须在仓库根跑。 */
    entryPoints: [path.join(ROOT, "src/entry", `${target}.ts`)],
    bundle: true,
    plugins: [rawTextPlugin, ...(prod ? [bundleGuardPlugin(outfile)] : [])],
    external: ["obsidian", "electron", "@codemirror/*", "os", "node:fs", "node:path"],
    format: "cjs",
    // foliate 的 mobi loader 用 BigInt 字面量，es2018 编不过；Obsidian 跑在近两年的
    // Chromium / iOS WKWebView 上，es2020 全绿（可选链、BigInt、globalThis 都支持）。
    target: "es2020",
    logLevel: "info",
    sourcemap: prod ? false : "inline",
    treeShaking: true,
    minify: prod,
    charset: "utf8",
    /* 赞赏码内置（src/shell/assets/reward-code.png）：png import 直接变 data URI
       字符串，源码里就是一行 import。为什么不走远端：图固定不变、68KB，
       为它单开一条二进制下载通道不划算（bz 那边同口径）。 */
    loader: { ".png": "dataurl" },
    define: {
      __BZ_READER_PRO__: "true",
      __BZ_DEV__: DEV ? "true" : "false",
      __BZ_BUILD_TAG__: JSON.stringify(BUILD_TAG),
    },
    outfile,
  });
  contexts.push({ ctx, outDir, target });
}

function copyStatic() {
  buildStyles();
  for (const { outDir } of contexts) {
    for (const file of ["manifest.json", "styles.css"]) {
      const src = path.join(ROOT, file);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(outDir, file));
    }
  }
  /* 发布构建额外落到仓库根：Obsidian 的自动审核按根目录的
     main.js + manifest.json + styles.css 核对构建产物，dist/ 只是本地布局。 */
  if (prod) {
    const srcDir = path.join(DIST, ACTIVE);
    for (const file of ["main.js", "manifest.json", "styles.css"]) {
      const from = path.join(srcDir, file);
      if (fs.existsSync(from)) fs.copyFileSync(from, path.join(ROOT, file));
    }
  }
  // 同步到 vault：只同步当前激活的那一版
  const srcDir = path.join(DIST, ACTIVE);
  for (const dir of VAULT_PLUGIN_DIRS) {
    if (!fs.existsSync(dir)) {
      console.log(`! vault 插件目录不存在，跳过同步：${dir}`);
      continue;
    }
    for (const file of ["main.js", "manifest.json", "styles.css"]) {
      const src = path.join(srcDir, file);
      if (fs.existsSync(src)) fs.copyFileSync(src, path.join(dir, file));
    }
    console.log(`✓ 已同步 ${ACTIVE} → ${dir}`);
  }
}

/**
 * watch 模式下自己盯 CSS：esbuild 的依赖图里只有 main.js 那条链，
 * src 下的样式文件改了它不会重建，样式与校验都会停在启动那一刻。
 * 监听每个源文件，防抖后重拼一次（保存时常触发两三次事件）。
 */
function watchStyleSources(onChange) {
  const files = [
    path.join(ROOT, "src/core/ui/tokens.css"),
    path.join(ROOT, "src/styles.css"),
    ...SHELL_STYLES.map((f) => path.join(ROOT, "src/shell/styles", f)),
  ].filter((p) => fs.existsSync(p));

  let timer = null;
  for (const file of files) {
    fs.watch(file, () => {
      if (timer) clearTimeout(timer);
      timer = setTimeout(() => {
        timer = null;
        onChange();
      }, 150);
    });
  }
}

if (mode === "watch") {
  for (const { ctx } of contexts) await ctx.watch();
  /**
   * watch 下样式写坏不该把进程杀掉：打印问题、保留上一份能用的 styles.css，
   * 继续等下一次保存。once / production 才直接失败退出。
   */
  const rebuildStyles = () => {
    try {
      copyStatic();
      console.log("[css] 样式已重拼");
    } catch (err) {
      console.error(String((err && err.message) || err));
      console.error("上一份 styles.css 保持不变，改好保存后会再试");
    }
  };
  rebuildStyles();
  watchStyleSources(rebuildStyles);
  console.log("watching for changes...");
} else {
  for (const { ctx } of contexts) await ctx.rebuild();
  try {
    copyStatic();
  } catch (err) {
    console.error(String((err && err.message) || err));
    process.exit(1);
  }
  for (const { ctx } of contexts) await ctx.dispose();
  process.exit(0);
}

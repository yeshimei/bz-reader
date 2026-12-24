declare module '*.png' {
  /** 构建期由 esbuild 的 `dataurl` loader 内联成 data URI 字符串 */
  const src: string;
  export default src;
}

/**
 * 任意文件按文本内联（`?raw`）：Vite / vitest 原生支持，esbuild 由
 * esbuild.config.mjs 里的 text-raw 插件实现。PDF Worker 源码靠它打进 main.js。
 */
declare module '*?raw' {
  const text: string;
  export default text;
}

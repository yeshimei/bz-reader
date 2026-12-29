/**
 * djb2 字符串哈希（src/core/hash.ts）
 *
 * 同一套算法原先散落在离线包、TTS 引擎、书库、语音缓存、剪藏本、封面色六处，
 * 每处各抄一份循环。这里收成唯一实现：缓存键 / 指纹 / 封面色都拿它当 key，
 * **算法与输出必须逐位保持不变**——旧缓存与旧指纹用它做 key，改了哈希值
 * 会把已有缓存、目录与配色全部打散。
 *
 * 返回无符号 32 位整数；要不要转 base36、要不要加前缀由调用方决定。
 */
export function djb2Hash(input: string): number {
  let h = 5381;
  for (let i = 0; i < input.length; i += 1) h = ((h << 5) + h + input.charCodeAt(i)) | 0;
  return h >>> 0;
}

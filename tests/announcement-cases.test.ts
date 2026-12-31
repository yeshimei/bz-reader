import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { parseBzrAnnouncement, resolveAnnouncement, type AnnounceTier } from '../src/data/bzr-data';

/* ============================================================
 * 公告统一规格对照用例（announcement-spec §8.1 / §8.2）。
 * 用例文件原样来自 bz/docs/announcement-cases.json（tests/fixtures 副本），
 * 期望值不可手改；逐条驱动 parse → resolve 断言。
 * ============================================================ */

interface AnnouncementCase {
  name: string;
  now: string;
  plugin: string;
  tier: AnnounceTier;
  locale: string;
  announcement: unknown;
  expect: Record<string, unknown>;
}

const cases = JSON.parse(
  readFileSync(join(__dirname, 'fixtures', 'announcement-cases.json'), 'utf8'),
) as { cases: AnnouncementCase[] };

describe('公告统一规格对照用例（announcement-cases.json）', () => {
  it.each(cases.cases.map((c) => [c.name, c] as const))('%s', (_name, c) => {
    const parsed = parseBzrAnnouncement(c.announcement);
    if (!parsed) {
      expect(c.expect).toEqual({ parsed: false, show: false });
      return;
    }
    const resolved = resolveAnnouncement(parsed, {
      now: new Date(c.now),
      plugin: c.plugin,
      tier: c.tier,
      locale: c.locale,
    });
    const actual = resolved ? { parsed: true, show: true, ...resolved } : { parsed: true, show: false };
    expect(actual).toEqual(c.expect);
  });
});

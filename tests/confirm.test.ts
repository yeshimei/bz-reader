import { describe, expect, it } from 'vitest';
import { confirmHtml, type ConfirmSpec } from '../src/core/ui/confirm';
import { confirmCardHtml } from '../src/shell/render/confirm-card';

/* 确认弹窗版式（2026-12-09）：这组断言盯的是「用户看到的结构」，
   不是某个 class 字符串的写法——标题在说明前、事实成对、按钮带角色、
   危险与主选各有各的类，文案一律转义。 */

const base: ConfirmSpec = {
  title: '移出《围城》？',
  actions: [{ role: 'ok', label: '移出书架', kind: 'primary' }],
};

describe('confirmHtml · 头部', () => {
  it('标题、眉题、说明各就各位，且顺序是眉题 → 标题 → 说明', () => {
    const html = confirmHtml({ ...base, kicker: '书架 · 归档', lead: '一条数据都不删。' });
    const k = html.indexOf('书架 · 归档');
    const t = html.indexOf('移出《围城》？');
    const l = html.indexOf('一条数据都不删。');
    expect(k).toBeGreaterThan(-1);
    expect(t).toBeGreaterThan(k);
    expect(l).toBeGreaterThan(t);
  });

  it('没有眉题与说明时不吐空容器', () => {
    const html = confirmHtml(base);
    expect(html).not.toContain('bzr-cf-kicker');
    expect(html).not.toContain('bzr-cf-lead');
  });
});

describe('confirmHtml · 正文结构', () => {
  it('事实是成对的标签与值，按传入顺序出现', () => {
    const html = confirmHtml({
      ...base,
      facts: [
        { k: '会保留', v: '进度 62% · 12 条划线' },
        { k: '不会动', v: '原文件' },
      ],
    });
    expect(html).toContain('会保留');
    expect(html).toContain('进度 62% · 12 条划线');
    expect(html.indexOf('会保留')).toBeLessThan(html.indexOf('不会动'));
    expect(html.match(/bzr-cf-fact\b/g)?.length).toBe(2);
  });

  it('空事实数组不生成列表', () => {
    expect(confirmHtml({ ...base, facts: [] })).not.toContain('bzr-cf-facts');
  });

  it('数字块一个大数一行说明', () => {
    const html = confirmHtml({ ...base, stats: [{ value: '12,480', label: '字 · 本章正文' }] });
    expect(html).toContain('12,480');
    expect(html).toContain('字 · 本章正文');
  });

  it('引文带出处', () => {
    const html = confirmHtml({ ...base, quote: { text: '结婚仿佛金漆的鸟笼', loc: '《围城》 · 第三章' } });
    expect(html).toContain('<blockquote');
    expect(html).toContain('结婚仿佛金漆的鸟笼');
    expect(html).toContain('《围城》 · 第三章');
  });

  it('提示条分警告与危险两档', () => {
    const warn = confirmHtml({ ...base, callouts: [{ text: '重认会覆盖已有页' }] });
    const danger = confirmHtml({ ...base, callouts: [{ kind: 'danger', text: '不能撤销' }] });
    expect(warn).toContain('is-warn');
    expect(danger).toContain('is-danger');
  });

  it('步骤按序号排，且不写死中文数字', () => {
    const html = confirmHtml({
      ...base,
      steps: [
        { title: '选服务商', desc: 'OpenAI 或本地' },
        { title: '填密钥', desc: '在设置里' },
      ],
    });
    expect(html).toContain('01');
    expect(html).toContain('02');
    expect(html.indexOf('选服务商')).toBeLessThan(html.indexOf('填密钥'));
  });

  it('自定义区原样插入（输入框等），由调用点负责转义', () => {
    const html = confirmHtml({ ...base, extra: '<input data-role="purge">' });
    expect(html).toContain('data-role="purge"');
  });
});

describe('confirmHtml · 按钮', () => {
  it('主选、危险、次选各挂各的类', () => {
    const html = confirmHtml({
      ...base,
      actions: [
        { role: 'cancel', label: '取消' },
        { role: 'del', label: '删除', kind: 'danger' },
        { role: 'ok', label: '移出书架', kind: 'primary' },
      ],
    });
    expect(html).toContain('is-primary');
    expect(html).toContain('is-danger');
    expect(html.match(/data-role=/g)?.length).toBe(3);
  });

  it('disabled 落到 attribute，不是只改颜色', () => {
    const html = confirmHtml({ ...base, actions: [{ role: 'del', label: '永久删除', kind: 'danger', disabled: true }] });
    expect(html).toMatch(/<button[^>]*disabled/);
  });

  it('壳层的动作标识也一起输出（data-act）', () => {
    const html = confirmHtml({ ...base, actions: [{ act: 'removebookdo', label: '移出书架', kind: 'primary' }] });
    expect(html).toContain('data-act="removebookdo"');
  });
});

describe('confirmHtml · 安全与可访问性', () => {
  it('标题、说明、事实值都转义，不执行标签', () => {
    const html = confirmHtml({
      title: '<img src=x onerror=alert(1)>',
      lead: '<script>alert(1)</script>',
      facts: [{ k: '路径', v: '<b>Books/x.epub</b>' }],
      actions: [{ role: 'ok', label: '<i>好</i>' }],
    });
    expect(html).not.toContain('<script>');
    expect(html).not.toContain('<img src=x');
    expect(html).not.toContain('<b>Books');
    expect(html).not.toContain('<i>好</i>');
  });

  it('不挂 aria-label / title（会变成 Obsidian 悬停气泡）', () => {
    const html = confirmHtml({
      ...base,
      facts: [{ k: '会保留', v: '进度' }],
      callouts: [{ text: '不可撤销' }],
      quote: { text: '引文' },
    });
    expect(html).not.toMatch(/\saria-label=/);
    expect(html).not.toMatch(/\stitle=/);
  });
});

describe('confirmCardHtml · 壳层外壳', () => {
  it('保留 .bzs-modal（彻底删除的输入框按它找输入框）', () => {
    const html = confirmCardHtml({ ...base, extra: '<input data-role="purge">' });
    expect(html).toContain('bzs-modal');
    expect(html).toContain('bzr-cf-host');
  });

  it('带输入框的弹层走 has-input（手机居中偏上，躲键盘）', () => {
    const withInput = confirmCardHtml({ ...base, extra: '<input data-role="purge">' });
    const plain = confirmCardHtml(base);
    expect(withInput).toContain('has-input');
    expect(plain).not.toContain('has-input');
  });

  it('调用点的额外遮罩类与卡片类原样带上', () => {
    const html = confirmCardHtml(base, { cls: 'is-center', mask: 'bzs-text-scrim' });
    expect(html).toContain('bzs-text-scrim');
    expect(html).toContain('is-center');
  });

  it('读屏能听到这是一张弹窗，且标题有隐藏文本', () => {
    const html = confirmCardHtml(base);
    expect(html).toContain('role="dialog"');
    expect(html).toContain('aria-modal="true"');
    expect(html).toContain('bzs-sr-only');
  });
});

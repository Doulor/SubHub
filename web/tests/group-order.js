async page => {
  const log = [];
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  const api = path => page.evaluate(async path => (await (await fetch(path)).json()), path);
  const names = async () => (await api('/api/groups')).groups.map(group => group.name);

  const before = await names();
  if (before.length < 2) return { skipped: '至少需要两个分组' };
  await page.goto('https://sub.doulor.cn/#/groups');
  await page.getByRole('group', { name: `${before[0]} 排序` }).getByRole('button', { name: `下移 ${before[0]}` }).click();
  await page.waitForTimeout(900);
  const after = await names();
  log.push(`下移后顺序：${after.join(' → ')}`);
  if (after[0] !== before[1] || after[1] !== before[0]) throw new Error(`顺序未生效：${before} → ${after}`);

  // 恢复原顺序，避免改变用户的默认出口
  await page.getByRole('group', { name: `${before[0]} 排序` }).getByRole('button', { name: `上移 ${before[0]}` }).click();
  await page.waitForTimeout(900);
  const restored = await names();
  log.push(`恢复后顺序：${restored.join(' → ')}`);
  if (JSON.stringify(restored) !== JSON.stringify(before)) throw new Error(`未恢复：${restored}`);
  return { log, errors, before, after, restored };
}

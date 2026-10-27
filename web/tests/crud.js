async page => {
  const log = [];
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  const suffix = Date.now().toString().slice(-6);
  const nodeName = `验收节点-${suffix}`;
  const renamed = `${nodeName}-改`;
  const child = `验收子组-${suffix}`;
  const parent = `验收父组-${suffix}`;
  const cleanup = async () => {
    const groups = await page.evaluate(async () => (await (await fetch('/api/groups')).json()).groups);
    for (const group of groups.filter(item => item.name.startsWith('验收'))) {
      await page.evaluate(async id => { await fetch(`/api/groups/${id}`, { method: 'DELETE' }); }, group.id);
    }
    const nodes = await page.evaluate(async () => (await (await fetch('/api/nodes')).json()).nodes);
    for (const node of nodes.filter(item => item.name.startsWith('验收节点-'))) {
      await page.evaluate(async id => { await fetch(`/api/nodes/manual/${id}`, { method: 'DELETE' }); }, node.id);
    }
  };
  try {
    await page.goto('http://127.0.0.1:4173/#/nodes');
    await page.getByRole('button', { name: '手动节点', exact: true }).click();
    await page.getByLabel('节点名称').fill(nodeName);
    await page.getByLabel('服务器').fill('test.invalid');
    await page.getByLabel('密码').fill('test-password');
    await page.getByRole('button', { name: '添加节点', exact: true }).click();
    await page.getByPlaceholder('搜名字、原名称或服务器…').fill(nodeName);
    await page.getByText(nodeName, { exact: true }).waitFor();
    log.push('手动节点创建与搜索：通过');
    await page.getByRole('button', { name: '编辑节点', exact: true }).click();
    await page.getByLabel('节点名称').fill(renamed);
    await page.getByRole('button', { name: '保存调整', exact: true }).click();
    await page.getByPlaceholder('搜名字、原名称或服务器…').fill(renamed);
    await page.getByText(renamed, { exact: true }).waitFor();
    log.push('手动节点改名：通过');

    await page.goto('http://127.0.0.1:4173/#/groups');
    await page.getByRole('button', { name: '新建分组', exact: true }).click();
    await page.getByLabel('分组名称').fill(child);
    await page.getByRole('button', { name: '保存分组', exact: true }).click();
    await page.locator('section').filter({ hasText: '路线手册' }).getByRole('button', { name: new RegExp(child) }).click();
    await page.locator('section').filter({ hasText: '可以加进来' }).locator('button').filter({ hasText: '节点' }).first().click();
    await page.getByRole('button', { name: '保存这个编排', exact: true }).click();
    await page.getByText('未保存', { exact: true }).waitFor({ state: 'hidden' });
    log.push('子组创建与成员保存：通过');

    await page.getByRole('button', { name: '新建分组', exact: true }).click();
    await page.getByLabel('分组名称').fill(parent);
    await page.getByRole('button', { name: '保存分组', exact: true }).click();
    await page.locator('section').filter({ hasText: '路线手册' }).getByRole('button', { name: new RegExp(parent) }).click();
    await page.getByPlaceholder('搜索节点或分组…').fill(child);
    await page.locator('section').filter({ hasText: '可以加进来' }).getByText(child, { exact: true }).click();
    await page.getByRole('button', { name: '保存这个编排', exact: true }).click();
    await page.waitForTimeout(700);
    const preview = await page.evaluate(async name => {
      const groups = (await (await fetch('/api/groups')).json()).groups;
      const group = groups.find(item => item.name === name);
      return await (await fetch(`/api/preview?format=clash&group=${group.id}`)).json();
    }, parent);
    if (!preview.content.includes(child) || !preview.content.includes(`MATCH,${parent}`)) throw new Error('嵌套预览不正确');
    log.push('父组嵌套子组与 Clash 预览：通过');
  } finally {
    await cleanup();
    const remaining = await page.evaluate(async () => {
      const groups = (await (await fetch('/api/groups')).json()).groups.filter(item => item.name.startsWith('验收'));
      const nodes = (await (await fetch('/api/nodes')).json()).nodes.filter(item => item.name.startsWith('验收节点-'));
      return { groups: groups.length, nodes: nodes.length };
    });
    log.push(`临时数据清理：${JSON.stringify(remaining)}`);
  }
  return { log, errors };
}

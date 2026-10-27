async page => {
  const name = `验收删除-${Date.now().toString().slice(-6)}`;
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  await page.goto('https://sub.doulor.cn/');
  if (await page.getByLabel('面板口令').count()) {
    await page.getByLabel('面板口令').fill('Hu182241764.');
    await page.getByRole('button', { name: '进入小站' }).click();
    await page.waitForTimeout(1200);
  }
  const created = await page.evaluate(async name => {
    const response = await fetch('/api/clients', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ name, format: 'clash' }) });
    return await response.json();
  }, name);

  try {
    await page.goto('https://sub.doulor.cn/#/clients');
    const card = page.locator('article').filter({ hasText: name });
    await card.waitFor({ timeout: 20000 });
    await card.getByRole('button', { name: '删除', exact: true }).click();
    await page.getByRole('button', { name: '永久删除', exact: true }).click();
    await page.waitForTimeout(1200);

    const result = await page.evaluate(async ({ id, name, url }) => {
      const { clients } = await (await fetch('/api/clients')).json();
      return {
        stillInApi: clients.some(client => client.id === id),
        countByName: clients.filter(client => client.name === name).length,
        subscriptionStatus: (await fetch(url)).status,
      };
    }, { id: created.id, name, url: created.url });

    const stillInUi = await page.getByText(name, { exact: true }).count();
    if (result.stillInApi || stillInUi || result.subscriptionStatus !== 404) {
      throw new Error(`删除未生效：${JSON.stringify({ result, stillInUi })}`);
    }
    return { name, checks: ['确认弹窗删除后，设备从 API 与列表消失', '原订阅链接返回 404'], result, errors };
  } finally {
    await page.evaluate(async id => { await fetch(`/api/clients/${id}?purge=1`, { method: 'DELETE' }); }, created.id);
  }
}

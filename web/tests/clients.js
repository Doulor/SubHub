async page => {
  const log = [];
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  const name = `验收设备-${Date.now().toString().slice(-6)}`;
  let clientId = null;
  try {
    await page.goto('http://127.0.0.1:4173/#/clients');
    await page.getByRole('button', { name: '给新设备配钥匙', exact: true }).click();
    await page.getByLabel('设备名称').fill(name);
    await page.getByRole('button', { name: '创建并生成链接', exact: true }).click();
    await page.getByText('钥匙配好了，收好它', { exact: true }).waitFor();
    const url = await page.getByLabel('订阅链接').inputValue();
    if (!url.includes('/sub/')) throw new Error('订阅链接缺失');
    log.push('设备创建与一次性链接：通过');
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    await page.getByRole('button', { name: '预览', exact: true }).first().click();
    await page.getByText('mixed-port: 7890', { exact: false }).first().waitFor({ timeout: 15000 });
    log.push('Clash 订阅预览：通过');
    await page.getByRole('button', { name: '关闭', exact: true }).click();

    await page.locator('article').filter({ hasText: name }).getByRole('button', { name: '轮换', exact: true }).click();
    await page.getByRole('button', { name: '轮换链接', exact: true }).click();
    await page.getByText('钥匙配好了，收好它', { exact: true }).waitFor();
    const newUrl = await page.getByLabel('订阅链接').inputValue();
    const status = await page.context().request.get(url).then(response => response.status());
    if (status !== 404 || newUrl === url) throw new Error(`旧 token 未失效或新 token 未变化: ${status}`);
    log.push('轮换后旧 token 404：通过');
    await page.getByRole('button', { name: '关闭', exact: true }).click();
    clientId = await page.evaluate(async name => (await (await fetch('/api/clients')).json()).clients.find(item => item.name === name)?.id, name);
  } finally {
    if (!clientId) clientId = await page.evaluate(async name => (await (await fetch('/api/clients')).json()).clients.find(item => item.name === name)?.id, name);
    if (clientId) await page.evaluate(async id => { await fetch(`/api/clients/${id}`, { method: 'DELETE' }); }, clientId);
    const remaining = await page.evaluate(async name => (await (await fetch('/api/clients')).json()).clients.filter(item => item.name === name && !item.revokedAt).length, name);
    log.push(`临时设备有效残留：${remaining}`);
  }
  return { log, errors };
}

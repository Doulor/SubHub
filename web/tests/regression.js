async page => {
  const result = { checks: [], errors: [] };
  page.on('pageerror', error => result.errors.push(String(error)));
  const name = `验收禁用-${Date.now().toString().slice(-6)}`;
  let id = null;
  let sourceOverride = null;
  const api = (path, method = 'GET', body) => page.evaluate(async ({ path, method, body }) => {
    const response = await fetch(path, { method, headers: body ? { 'content-type': 'application/json' } : undefined, body: body ? JSON.stringify(body) : undefined });
    return { status: response.status, data: await response.json() };
  }, { path, method, body });
  try {
    const created = await api('/api/nodes/manual', 'POST', { name, type: 'hysteria2', params: { server: 'test.invalid', port: 443, password: 'test' } });
    id = created.data.id;
    await api(`/api/nodes/manual/${id}`, 'PATCH', { name, enabled: 0, sort: -9, params: { up: '88 Mbps' } });
    let nodes = (await api('/api/nodes')).data.nodes;
    let node = nodes.find(item => item.id === id);
    if (!node || node.enabled || node.sortWeight !== -9) throw new Error(`手动禁用失败：${JSON.stringify(node)}`);
    result.checks.push('手动节点禁用后仍可见，排序保留');
    await api(`/api/nodes/manual/${id}`, 'PATCH', { enabled: 1 });
    node = (await api('/api/nodes')).data.nodes.find(item => item.id === id);
    if (!node?.enabled || node.sortWeight !== -9) throw new Error('手动节点无法恢复');
    result.checks.push('手动节点禁用后可恢复');

    const source = nodes.find(item => item.kind === 'source_node');
    sourceOverride = source.id;
    await api(`/api/nodes/source_node/${source.id}`, 'PATCH', { nameOverride: '验收临时覆盖', sortWeight: -9, paramsPatch: '{"up":"88 Mbps"}' });
    await api(`/api/nodes/source_node/${source.id}`, 'PATCH', { enabled: 1 });
    node = (await api('/api/nodes')).data.nodes.find(item => item.id === source.id);
    if (node?.paramsPatch !== '{"up":"88 Mbps"}' || node.sortWeight !== -9 || node.name !== '验收临时覆盖') throw new Error(`覆盖被部分 PATCH 清空：${JSON.stringify(node)}`);
    result.checks.push('源节点部分 PATCH 保留参数覆盖、排序与改名');

    await page.goto('https://sub.doulor.cn/#/sources');
    await page.getByRole('button', { name: '添加订阅源', exact: true }).click();
    const input = page.getByLabel('来源名称');
    await input.pressSequentially('焦点测试', { delay: 100 });
    if (await input.inputValue() !== '焦点测试' || !(await input.evaluate(element => document.activeElement === element))) throw new Error('弹窗输入焦点丢失');
    result.checks.push('弹窗连续输入不失焦');
    await page.keyboard.press('Escape');
    if (await page.getByRole('dialog').count()) throw new Error('Escape 未关闭弹窗');
    result.checks.push('Escape 关闭弹窗');
  } finally {
    if (id) await api(`/api/nodes/manual/${id}`, 'DELETE');
    if (sourceOverride) await api(`/api/nodes/source_node/${sourceOverride}`, 'DELETE');
    const nodes = (await api('/api/nodes')).data.nodes;
    result.remaining = nodes.filter(item => item.name.startsWith('验收')).length;
  }
  return result;
}

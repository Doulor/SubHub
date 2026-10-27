async page => {
  const measure = async (placeholder) => {
    const input = page.getByPlaceholder(placeholder);
    const icon = page.locator(`div.relative:has(> input[placeholder="${placeholder}"]) > svg`).first();
    const padding = await input.evaluate(el => getComputedStyle(el).paddingLeft);
    const iconRect = await icon.evaluate(el => el.getBoundingClientRect());
    const box = await input.evaluate(el => el.getBoundingClientRect());
    return {
      placeholder,
      paddingLeft: padding,
      iconFromLeft: Math.round(iconRect.left - box.left),
      iconRight: Math.round(iconRect.right - box.left),
      textStart: parseFloat(padding),
      overlap: iconRect.right > box.left + parseFloat(padding),
    };
  };

  await page.goto('https://sub.doulor.cn/#/nodes');
  await page.getByPlaceholder('搜名字、原名称或服务器…').waitFor({ timeout: 20000 });
  const nodes = await measure('搜名字、原名称或服务器…');
  await page.screenshot({ path: 'subhub/web/.build/nodes-search.png' });

  await page.goto('https://sub.doulor.cn/#/groups');
  await page.getByPlaceholder('搜索节点或分组…').waitFor({ timeout: 20000 });
  const groups = await measure('搜索节点或分组…');
  await page.screenshot({ path: 'subhub/web/.build/groups-search.png' });

  // 旧口令必须失效，新口令必须可用
  await page.evaluate(async () => { await fetch('/api/logout', { method: 'POST' }); });
  const auth = await page.evaluate(async () => {
    const login = async password => (await fetch('/api/login', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ password }) })).status;
    return { oldPassword: await login('p6PEZ1iwa8vCGBWxT7'), newPassword: await login('Hu182241764.') };
  });

  return { nodes, groups, auth };
}

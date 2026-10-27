async page => {
  const results = [];
  const errors = [];
  page.on('pageerror', error => errors.push(String(error)));
  for (const item of [
    ['sources', '添加订阅源'],
    ['nodes', '手动节点'],
    ['groups', '新建分组'],
    ['clients', '给新设备配钥匙'],
    ['traffic', '近 7 天流量趋势'],
  ]) {
    await page.goto(`http://127.0.0.1:4173/#/${item[0]}`);
    await page.getByText(item[1], { exact: true }).first().waitFor({ timeout: 15000 });
    await page.waitForTimeout(400);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
    results.push({ page: item[0], title: await page.locator('h1').innerText(), overflow, text: (await page.locator('main').innerText()).slice(0, 180).replace(/\s+/g, ' ') });
    await page.screenshot({ path: `subhub/web/.build/${item[0]}-v2.png` });
  }
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('http://127.0.0.1:4173/#/overview');
  await page.waitForTimeout(700);
  const mobileOverflow = await page.evaluate(() => document.documentElement.scrollWidth > window.innerWidth);
  await page.screenshot({ path: 'subhub/web/.build/mobile-overview-v2.png' });
  return { results, mobileOverflow, errors };
}

async page => {
  await page.goto('https://sub.doulor.cn/#/clients', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const cards = await page.locator('article').allInnerTexts();
  const hasAccountLine = cards.some(text => text.includes('节点账号'));
  const bound = cards.filter(text => /节点账号[\s\S]*?(doulor-kr|lxy)/.test(text)).length;
  await page.screenshot({ path: 'subhub/web/.build/kr-bind-clients.png' });

  await page.goto('https://sub.doulor.cn/#/traffic');
  await page.waitForTimeout(1200);
  const traffic = await page.locator('main').innerText();
  const hasDeviceBook = traffic.includes('设备流量簿');
  const hasBoundBadge = traffic.includes('已绑定') || traffic.includes('未绑定');
  await page.screenshot({ path: 'subhub/web/.build/kr-bind-traffic.png' });
  return { hasAccountLine, boundCards: bound, hasDeviceBook, hasBoundBadge, sample: traffic.slice(0, 260).replace(/\s+/g, ' ') };
}

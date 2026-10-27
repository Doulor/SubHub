async page => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('https://sub.doulor.cn/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(700);
  if (await page.locator('input[type=password]').count()) {
    await page.locator('input[type=password]').fill('Hu182241764.');
    await page.getByRole('button', { name: /进入小站/ }).click();
    await page.waitForTimeout(1800);
  }

  const pages = ['overview', 'sources', 'nodes', 'groups', 'clients', 'traffic'];
  const report = [];
  for (const name of pages) {
    await page.goto('https://sub.doulor.cn/#/' + name, { waitUntil: 'networkidle' });
    await page.waitForTimeout(1100);
    const info = await page.evaluate(() => {
      const docW = document.documentElement.clientWidth;
      const scrollW = document.documentElement.scrollWidth;
      // 找出超出右边界的元素
      const bad = [];
      document.querySelectorAll('*').forEach((el) => {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.right > docW + 1 && r.left < docW) {
          bad.push({
            tag: el.tagName.toLowerCase(),
            cls: (el.className || '').toString().slice(0, 48),
            text: (el.textContent || '').trim().slice(0, 22),
            right: Math.round(r.right),
          });
        }
      });
      return { docW, scrollW, overflow: scrollW - docW, bad: bad.slice(0, 6) };
    });
    report.push({ page: name, ...info });
  }
  await page.screenshot({ path: 'subhub/web/.build/mobile-clients.png' });
  return report;
}

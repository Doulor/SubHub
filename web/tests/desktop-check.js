async page => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('https://sub.doulor.cn/#/clients', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const btn = await page.getByRole('button', { name: /配钥匙|配新钥匙/ }).first().innerText();
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  return { desktopLabel: btn.replace(/\s+/g, ' '), overflow };
}
async page => {
  await page.goto('https://sub.doulor.cn/#/clients', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);

  // 复制链接按钮
  const copyButtons = await page.getByRole('button', { name: '复制链接' }).count();
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await page.getByRole('button', { name: '复制链接' }).first().click();
  await page.waitForTimeout(900);
  const toast = await page.locator('body').innerText();
  const copied = await page.evaluate(() => navigator.clipboard.readText().catch(() => ''));
  const sparkCanvas = await page.locator('canvas').count();

  await page.screenshot({ path: 'subhub/web/.build/link-copy.png' });

  return {
    copyButtons,
    toastHasCopied: toast.includes('订阅链接已复制'),
    clipboardLooksLikeSub: /^https:\/\/sub\.doulor\.cn\/sub\/[A-Za-z0-9_-]{20,}$/.test(copied.trim()),
    clipboardLen: copied.trim().length,
    canvasCount: sparkCanvas,
  };
}

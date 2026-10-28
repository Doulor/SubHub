async page => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('https://sub.doulor.cn/#/sources', { waitUntil: 'networkidle' });
  await page.waitForTimeout(900);

  // 需要就先登录
  const pwd = page.locator('input[type=password]');
  if (await pwd.count()) {
    await pwd.fill('Hu182241764.');
    await page.getByRole('button', { name: /进入小站/ }).click();
    await page.waitForTimeout(2000);
  }
  await page.goto('https://sub.doulor.cn/#/sources', { waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const out = {};
  const main = await page.locator('main').innerText();
  out.hasSources = /大姨子的诱惑|小苏打/.test(main);

  // 找编辑按钮
  const editBtn = page.locator('button[aria-label*="编辑"], button[title*="编辑"], button:has-text("编辑")');
  out.editBtnCount = await editBtn.count();
  if (out.editBtnCount) {
    await editBtn.first().click();
    await page.waitForTimeout(700);
  }

  const dialog = page.locator('[role=dialog]');
  out.dialogCount = await dialog.count();
  if (out.dialogCount) {
    out.dialogText = (await dialog.first().innerText()).slice(0, 140).replace(/\s+/g, ' ');
    const urlInput = dialog.locator('input[type=url]');
    out.urlInputCount = await urlInput.count();
    if (out.urlInputCount) {
      out.urlDisabled = await urlInput.first().isDisabled();
      out.urlPlaceholder = await urlInput.first().getAttribute('placeholder');
      await urlInput.first().fill('https://example.com/probe?token=1');
      out.typed = (await urlInput.first().inputValue()).includes('example.com');
      await urlInput.first().fill('');
      out.dialogButtons = await dialog.locator('button').evaluateAll((els) => els.map((e) => (e.textContent || '').trim()));
    }
  }
  await page.screenshot({ path: 'subhub/web/.build/source-url-edit.png' });
  return out;
}

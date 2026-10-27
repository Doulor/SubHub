async page => {
  await page.goto('https://sub.doulor.cn/#/clients', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1000);
  const body = await page.locator('body').innerText();
  const cards = await page.locator('article').count();
  await page.screenshot({ path: 'subhub/web/.build/no-rotate.png' });

  // 点开「新建节点账号」看对话框
  const newAccountBtn = await page.getByRole('button', { name: '新建节点账号' }).count();
  let dialogTitle = '';
  if (newAccountBtn) {
    await page.getByRole('button', { name: '新建节点账号' }).click();
    await page.waitForTimeout(500);
    dialogTitle = (await page.locator('[role=dialog]').innerText()).slice(0, 80).replace(/\s+/g, ' ');
    await page.screenshot({ path: 'subhub/web/.build/new-account-dialog.png' });
    await page.keyboard.press('Escape');
  }

  return {
    cards,
    rotateGone: !body.includes('轮换'),
    copyLinkPresent: body.includes('复制链接'),
    newAccountBtn,
    dialogTitle,
    hintUpdated: body.includes('点「吊销」让旧链接立即失效'),
  };
}

async page => {
  await page.goto('https://sub.doulor.cn/#/traffic', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);

  const before = await page.locator('main').innerText();
  const hasSelect = await page.locator('select[aria-label="按用户查看"]').count();
  const options = hasSelect
    ? await page.locator('select[aria-label="按用户查看"] option').allInnerTexts()
    : [];

  // 选择 doulor-kr
  let afterText = '';
  let titleChanged = false;
  if (hasSelect) {
    await page.selectOption('select[aria-label="按用户查看"]', 'doulor-kr');
    await page.waitForTimeout(1400);
    afterText = await page.locator('main').innerText();
    titleChanged = afterText.includes('Doulor · 近 7 天流量趋势');
  }
  await page.screenshot({ path: 'subhub/web/.build/per-user.png', fullPage: false });

  // 再点设备流量簿的第一行（应切换/清除筛选）
  const rows = page.locator('div.cursor-pointer');
  const rowCount = await rows.count();
  if (rowCount) {
    await rows.first().click();
    await page.waitForTimeout(1300);
  }
  const afterClick = await page.locator('main').innerText();

  return {
    hasSelect,
    optionCount: options.length,
    firstOptions: options.slice(0, 4),
    titleChanged,
    kpiSwitched: afterText.includes('该用户流量'),
    showsAccount: afterText.includes('doulor-kr'),
    rowCount,
    afterClickHasUser: afterClick.includes('该用户流量') || afterClick.includes('近 7 天流量趋势'),
    sample: afterText.slice(0, 200).replace(/\s+/g, ' '),
  };
}

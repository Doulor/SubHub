async page => {
  await page.setViewportSize({ width: 1440, height: 900 });
  await page.goto('https://sub.doulor.cn/#/nodes', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1400);

  const body = await page.locator('main').innerText();
  const hasThree = ['ε٩', '邮箱：A@doulor.cn', '网页：cloud.doulor.cn'].filter((t) => body.includes(t));

  // 找到这三个节点所在行的操作按钮
  const rows = await page.locator('tbody tr').allInnerTexts();
  const manualRows = rows.filter((r) => /ε٩|邮箱：A@doulor|网页：cloud\.doulor/.test(r));

  return {
    namesShown: hasThree,
    manualRowCount: manualRows.length,
    sampleRow: manualRows[0] ? manualRows[0].replace(/\s+/g, ' ').slice(0, 90) : '',
  };
}

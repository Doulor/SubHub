async page => {
  await page.setViewportSize({ width: 1440, height: 950 });
  await page.goto('https://sub.doulor.cn/#/nodes', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);
  const pwd = page.locator('input[type=password]');
  if (await pwd.count()) {
    await pwd.fill('Hu182241764.');
    await page.getByRole('button', { name: /进入小站/ }).click();
    await page.waitForTimeout(2000);
  }
  await page.goto('https://sub.doulor.cn/#/nodes', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1500);

  const out = {};
  const importBtn = page.getByRole('button', { name: '从链接导入' });
  out.hasImportButton = await importBtn.count();
  await importBtn.first().click();
  await page.waitForTimeout(600);

  const dialog = page.locator('[role=dialog]');
  out.dialogTitle = (await dialog.innerText()).slice(0, 40).replace(/\s+/g, ' ');

  const vmessB64 = 'eyJ2IjoiMiIsInBzIjoidm1lc3Mt5rWL6K+V6IqC54K5IiwiYWRkIjoidGVzdC5leGFtcGxlLmNvbSIsInBvcnQiOiI0NDMiLCJpZCI6IjExMTExMTExLTIyMjItMzMzMy00NDQ0LTU1NTU1NTU1NTU1NSIsImFpZCI6IjAiLCJzY3kiOiJhdXRvIiwibmV0Ijoid3MiLCJ0eXBlIjoibm9uZSIsImhvc3QiOiJ0ZXN0LmV4YW1wbGUuY29tIiwicGF0aCI6Ii93cyIsInRscyI6InRscyIsInNuaSI6InRlc3QuZXhhbXBsZS5jb20ifQ==';
  const input = [
    'vless://028f2b53-14d1-4716-8b3f-42c9d8718f7b@sub.cr7mm.de5.net:443?security=tls&type=ws&host=sub.cr7mm.de5.net&fp=chrome&sni=sub.cr7mm.de5.net&path=%2F&encryption=none#edgetunnel-test',
    'vmess://' + vmessB64,
    'ssr://不支持的协议测试',
  ].join('\n');

  await dialog.locator('textarea').fill(input);
  await page.waitForTimeout(900);

  const preview = await dialog.innerText();
  out.previewText = preview.replace(/\s+/g, ' ').slice(0, 320);
  out.counts = {
    identified: (preview.match(/识别到 (\d+) 条/) || [])[1],
    failed: (preview.match(/失败 (\d+) 条/) || [])[1],
    hasVlessBadge: preview.includes('vless × 1'),
    hasVmessBadge: preview.includes('vmess × 1'),
    showsEdgetunnel: preview.includes('edgetunnel-test'),
    showsVmessNode: preview.includes('vmess-测试节点'),
    showsUnsupported: preview.includes('暂不支持'),
  };
  await page.screenshot({ path: 'subhub/web/.build/import-dialog.png' });
  return out;
}

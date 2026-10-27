async page => {
  await page.goto('https://sub.doulor.cn/#/clients', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(900);
  const card = page.locator('section').filter({ hasText: '订阅标题' });
  const exists = await card.count();
  const value = exists ? await card.locator('input').first().inputValue() : null;
  await page.screenshot({ path: 'subhub/web/.build/title-card.png' });
  return { cardCount: exists, inputValue: value, bodyHasTitle: (await page.locator('body').innerText()).includes('订阅标题') };
}

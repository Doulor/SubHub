async page => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.goto('https://sub.doulor.cn/', { waitUntil: 'networkidle' });
  await page.waitForTimeout(800);

  const onLogin = await page.locator('input[type=password]').count();
  if (onLogin) {
    await page.locator('input[type=password]').fill('Hu182241764.');
    await page.getByRole('button', { name: /进入小站/ }).click();
    await page.waitForTimeout(2000);
  }

  // 是否真的进了面板（关键：不弹回登录页）
  const passwordStillThere = await page.locator('input[type=password]').count();
  const body = await page.locator('body').innerText();
  const cookieCount = (await page.context().cookies()).filter(c => c.name === 'subhub_session').length;
  const cookie = (await page.context().cookies()).find(c => c.name === 'subhub_session');
  const secure = cookie ? cookie.secure : null;

  await page.waitForTimeout(1200);
  await page.screenshot({ path: 'subhub/web/.build/mobile-login.png' });

  // 再刷新一次，确认会话保持（手机常见问题就是刷新就掉）
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1200);
  const stillIn = (await page.locator('input[type=password]').count()) === 0;
  const navText = (await page.locator('body').innerText()).slice(0, 120).replace(/\s+/g, ' ');

  return {
    loginPageShown: onLogin > 0,
    kickedBack: passwordStillThere > 0,
    cookieCount,
    cookieSecure: secure,
    survivedReload: stillIn,
    page: navText,
  };
}

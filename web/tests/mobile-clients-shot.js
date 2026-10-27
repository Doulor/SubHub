async page => {
  await page.setViewportSize({ width: 375, height: 812 });
  await page.goto('https://sub.doulor.cn/#/clients', { waitUntil: 'networkidle' });
  await page.reload({ waitUntil: 'networkidle' });
  await page.waitForTimeout(1400);

  const info = await page.evaluate(() => {
    const docW = document.documentElement.clientWidth;
    const btns = [...document.querySelectorAll('button')]
      .filter((b) => /新建节点账号|给新设备配钥匙/.test(b.textContent || ''))
      .map((b) => {
        const r = b.getBoundingClientRect();
        return { text: (b.textContent || '').trim(), left: Math.round(r.left), right: Math.round(r.right), w: Math.round(r.width) };
      });
    return { docW, scrollW: document.documentElement.scrollWidth, btns };
  });
  await page.screenshot({ path: 'subhub/web/.build/mobile-clients-fixed.png' });
  return info;
}

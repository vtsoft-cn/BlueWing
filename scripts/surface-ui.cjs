const assert = require('node:assert/strict');
const {setTimeout:wait} = require('node:timers/promises');

// Set the real preferences once, then check the rendered surfaces. Include
// the older VPN stylesheet and the selected/drag-ready rows, not just Card.
module.exports = async ({js,tab,click,press,ready,fill}) => {
  await tab('主题');
  await click('[data-preset=matrix]');
  await press('样式细节');
  for(const [label,n] of [['卡片圆角',23],['边框粗细',2],['卡片阴影',100]]){
    const target = `input[aria-label="${label}"]`;
    await ready('!!document.querySelector('+JSON.stringify(target)+')');
    await fill(target,String(n));
    await js(`document.querySelector('${target}').dispatchEvent(new Event('pointerup',{bubbles:true}))`);
    await wait(150);
  }
  const selectors = ['.bw-card','.bw-import','.bw-care-notice','.vpn-profile-item','.vpn-connection-card',
    '.vpn-resource-card','.vpn-routing-overview','.vpn-proxy-card'];
  const summary = new Set();
  const pages = ['首页','节点','VPN 接入','订阅','网站分流','应用分流','DNS','流量路径','网站实测','测速',
    '连接诊断','故障回看','日志','设置','主题','系统代理','TUN','高级','备份','关于'];
  for(const label of pages) {
    const {tab:id} = await tab(label);
    await ready(`!!document.querySelector('main :is(${selectors.join(',')})')`);
    await wait(280);
    const report = await js(`(()=>{
      const root = document.documentElement;
      const cards = [...document.querySelectorAll('main :is(${selectors.join(',')})')]
        .filter(c=>c.offsetHeight && !c.closest('dialog,[inert],[role=dialog]'));
      const key = '--bw-shadow';
      const saved = root.style.getPropertyValue(key);
      const report = cards.map(c=>{
        const s = getComputedStyle(c);
        return {name:c.className,r:s.borderTopLeftRadius,w:s.borderTopWidth,on:s.boxShadow};
      });
      // A preference change is synchronous, even when the page remains open.
      try {
        root.style.setProperty(key,'0');
        cards.forEach((c,i)=>{report[i].off=getComputedStyle(c).boxShadow;});
      } finally {root.style.setProperty(key,saved);}
      const spacing = ['.vpn-profile-items','.vpn-detail-column'].map(selector=>{
        const pane = document.querySelector(selector);
        if(!pane)return null;
        const p = pane.getBoundingClientRect();
        return Math.min(...cards.filter(c=>pane.contains(c)).map(c=>{
          const r=c.getBoundingClientRect();
          return Math.min(r.left-p.left,p.left+pane.clientWidth-r.right);
        }));
      });
      const importer=document.querySelector('.bw-sub-import:not([inert]) > div');
      return {report,spacing,clip:importer&&getComputedStyle(importer).overflowClipMargin};
    })()`);
    assert.ok(report.report.length,label+' has no visible cards');
    for(const {name,r,w,on,off} of report.report){
      const where=id+' '+name;
      assert.equal(r,'23px',where+' corner radius');
      assert.equal(w,'2px',where+' border');
      assert.notEqual(on,off,where+' shadow ignored settings');
      assert.ok(!/rgb\(|rgba\([^)]+,\s*0\.[1-9]/.test(off),where+' retained a shadow at zero: '+off);
      summary.add(name.split(' ')[0]);
    }
    if(id==='vpn-access')assert.ok(report.spacing.every(gap=>gap>=4),JSON.stringify(report.spacing));
    if(report.clip)assert.ok(parseFloat(report.clip)>=8,'Subscription import shadow clipped');
  }
  for(const key of ['bw-card','vpn-profile-item','vpn-connection-card','vpn-resource-card','bw-import'])assert.ok(summary.has(key),key);
  console.log('Shared radius, borders and shadow on',pages.length,'pages, including scrollable VPN columns');
};

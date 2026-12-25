'use strict';
const {setTimeout:delay}=require('node:timers/promises');

// Poll from Node. Playwright 1.52 evaluates the predicate as a string again
// on each animation frame, which the portal CSP blocks after the first check.
async function waitForMedia(page,condition,timeout=9000){
  const deadline=performance.now()+timeout;
  while(!await page.evaluate(condition)){
    if(performance.now()>=deadline)throw new Error('等待素材状态超时 ('+timeout+' ms) '+condition);
    await delay(50);
  }
}
module.exports={waitForMedia};

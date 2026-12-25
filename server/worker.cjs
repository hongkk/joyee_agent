'use strict';
const { build } = require('./pack.cjs');
let ccProcess;
let stopping = false;
const send = (payload) => {
  if (process.connected) process.send(payload);
};
function stop() {
  stopping = true;
  if (ccProcess) ccProcess.kill();
  else process.exit(2);
}
process.on('disconnect', stop);
process.on('message', async (msg) => {
  if (msg.type === 'stop') return stop();
  if (msg.type !== 'build') return;
  try {
    const result = await build(msg.job, {
      progress: (stage, pct) => send({ type: 'progress', stage, pct }),
      child: (c) => {
        ccProcess = c;
        if (stopping && c) c.kill();
      },
      log: (message) => send({ type: 'log', message }),
      tracking: (report) => send({ type: 'tracking', report }),
    });
    if (!stopping) send({ type: 'result', result });
  } catch (e) {
    console.error(e.stack);
    send({ type: 'failure', error: e.message.slice(0, 650) });
  } finally {
    process.off('disconnect', stop);
    if (process.connected) process.disconnect();
  }
});

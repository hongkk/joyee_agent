'use strict';
// Pass only OS paths, locale and build settings to the isolated compiler copy.
// In particular no model settings, optional media services or account secrets.
const keep=/^(?:APPDATA|LOCALAPPDATA|PROGRAMFILES(?:\(X86\))?|PROGRAMW6432|PROGRAMDATA|SYSTEMROOT|WINDIR|COMSPEC|PATH|PATHEXT|PROCESSOR_ARCHITECTURE|NUMBER_OF_PROCESSORS|TEMP|TMP|TMPDIR|SYSTEMDRIVE|HOME|USERPROFILE|USERNAME|USER|HOMEPATH|HOMEDRIVE|LANG|LANGUAGE|LC_ALL|TZ|COCOS_CLI_JS|COCOS_ENGINE|PLAYCRAFT_HOME)$/i;
function buildEnv(source=process.env){
  return Object.fromEntries(Object.entries(source).filter(([k])=>keep.test(k)));
}
module.exports={buildEnv};

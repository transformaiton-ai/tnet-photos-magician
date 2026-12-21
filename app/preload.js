'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = name => arg => ipcRenderer.invoke(name, arg);
contextBridge.exposeInMainWorld('magician', {
  version: call('version'), chooseFolder: call('choose-folder'),
  chooseDestination: call('choose-destination'), cancel: call('cancel'),
  sortImages: call('sort-images'), approvePlan: call('approve-plan'),
  rejectPlan: call('reject-plan'), openPath: call('open-path'),
  deepScanStatus: call('deep-scan-status'), deepScanQueue: call('deep-scan-queue'),
  deepScanImport: call('deep-scan-import'), deepScanReset: call('deep-scan-reset'),
  search: call('search'),
  peopleStatus: call('people-status'), peopleDownloadModels: call('people-download-models'),
  peopleRepairModels: call('people-repair-models'),
  peopleScan: call('people-scan'), peopleList: call('people-list'),
  peopleName: call('people-name'), peopleMerge: call('people-merge'),
  peopleIgnore: call('people-ignore'), peopleUnignore: call('people-unignore'),
  thumb: call('thumb'), faceThumb: call('face-thumb'),
  settingsGet: call('settings-get'), settingsSet: call('settings-set'),
  appInfo: call('app-info'), openExternal: call('open-external'),
  updateCheck: call('update-check'), updateApp: call('update-app'),
  restartApp: call('restart-app'),
  aloAsk: call('alo-ask'), aloReplyCheck: call('alo-reply-check'),
  onProgress: cb => ipcRenderer.on('progress', (_e, p) => cb(p)),
});

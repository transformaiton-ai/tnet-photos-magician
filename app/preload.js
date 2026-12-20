'use strict';
const { contextBridge, ipcRenderer } = require('electron');
const call = name => arg => ipcRenderer.invoke(name, arg);
contextBridge.exposeInMainWorld('magician', {
  version: call('version'), chooseFolder: call('choose-folder'),
  chooseDestination: call('choose-destination'), cancel: call('cancel'),
  sortImages: call('sort-images'), approvePlan: call('approve-plan'),
  rejectPlan: call('reject-plan'), openPath: call('open-path'),
  deepScanStatus: call('deep-scan-status'), deepScanQueue: call('deep-scan-queue'),
  deepScanImport: call('deep-scan-import'), search: call('search'),
  peopleStatus: call('people-status'), peopleDownloadModels: call('people-download-models'),
  peopleScan: call('people-scan'), peopleList: call('people-list'),
  peopleName: call('people-name'), peopleMerge: call('people-merge'),
  peopleIgnore: call('people-ignore'), peopleUnignore: call('people-unignore'),
  thumb: call('thumb'), faceThumb: call('face-thumb'),
  onProgress: cb => ipcRenderer.on('progress', (_e, p) => cb(p)),
});

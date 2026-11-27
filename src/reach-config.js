'use strict';
module.exports = {
  prefix: 'zovoGolintview',
  triesKey: 'zovoGolintview.proTrial',
  slot: '#protools',
  tools: [
    { id: 'auditGoToolchain', title: 'Audit Go release & lint config', command: 'zovoGolintview.auditGoToolchain' },
    { id: 'diffGoConfigs', title: 'Compare two Go toolchain configs', command: 'zovoGolintview.diffGoConfigs' },
    { id: 'exportGoInventory', title: 'Export Go config inventory', command: 'zovoGolintview.exportGoInventory' },
  ],
};

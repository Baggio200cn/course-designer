'use strict';
const store = require('../../services/course-basis.service');
function register(ipcMain, getDeps) {
  const handle = fn => async (_event, payload = {}) => {
    try {
      const { db } = getDeps();
      return { success: true, data: await fn(db, Number(payload.notebookId), payload) };
    } catch (e) {
      return { success: false, error: e.message, code: e.code || 'ERROR', noRetry: true };
    }
  };
  ipcMain.handle('v2:courseRetentionAcknowledge', handle(store.acknowledgeRetention));
  ipcMain.handle('v2:courseBasisStatus', handle((db, id, p) => store.status(db, id, p)));
  ipcMain.handle('v2:courseBasisRecord', handle((db, id, p) => store.record(db, id, p)));
  ipcMain.handle('v2:courseBasisCompare', handle((db, id, p) => store.compare(db, id, p)));
  ipcMain.handle('v2:courseBasisImpact', handle((db, id) => require('../../services/lecture-lineage.service').audit(db, id)));
  ipcMain.handle('v2:courseReviewOverview', handle((db, id) => require('../../services/course-review-overview.service').overview(db, id)));
  ipcMain.handle('v2:courseDeliveryHistory', handle((db, id) => require('../../services/course-delivery.service').list(db, id)));
  ipcMain.handle('v2:courseDeliveryHandoff', handle((db, id, p) => require('../../services/course-delivery.service').reportHandoff(db, { ...p, notebookId: id })));
}
module.exports = { register };

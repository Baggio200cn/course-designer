'use strict';
const service = require('../../services/school-assets.service');
const rules = require('../../services/rule-candidate.service');
const release = require('../../services/rule-release.service');
function register(ipcMain, getDeps) {
  for (const [channel, method] of Object.entries({
    schoolAssetOrganizations: 'organizations', schoolAssetSourceOptions: 'sourceOptions',
    schoolAssetSubmit: 'submit', schoolAssetList: 'list', schoolAssetReview: 'review', schoolAssetAdopt: 'adopt',
  })) ipcMain.handle(`v2:${channel}`, async (_event, payload = {}) => {
    try { return { success: true, data: await service[method](getDeps().db, payload) }; }
    catch (e) { return { success: false, error: e.message, code: e.code || 'ERROR', noRetry: true }; }
  });
  for (const [channel, method] of Object.entries({ schoolRuleCandidateList: 'list', schoolRuleCandidateSubmit: 'submit' })) {
    ipcMain.handle(`v2:${channel}`, async (_event, payload = {}) => {
      try { return { success: true, data: await rules[method](getDeps().db, payload) }; }
      catch (e) { return { success: false, error: e.message, noRetry: true }; }
    });
  }
  for (const [channel, method] of Object.entries({ schoolRuleReviewList: 'reviewList', schoolRulePublish: 'publish', schoolRuleWithdraw: 'withdraw' })) {
    ipcMain.handle(`v2:${channel}`, async (_event, payload = {}) => {
      try { return { success: true, data: await release[method](getDeps().db, payload) }; }
      catch (e) { return { success: false, error: e.message, noRetry: true }; }
    });
  }
}
module.exports = { register };

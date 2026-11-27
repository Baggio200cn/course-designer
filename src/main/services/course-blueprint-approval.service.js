'use strict';

const contract = require('./teaching-plan-contract.service');
const { withNotebookLock } = require('./course-material-write.service');
const { FlowError, applyTransition } = require('../jobs/flow-store');

async function loadInputs(db, notebookId) {
  const notebook = await db.getNotebookById(notebookId);
  const artifacts = await db.listArtifacts({ notebookId });
  return {artifacts, materials: notebook?.courseMaterials || []};
}

function verifiedBasis({artifacts, materials}) {
  const blueprint = contract.readCourseBlueprint(artifacts, materials);
  if (!blueprint) throw new FlowError('BLUEPRINT_REQUIRED', '请先确认含知识点、正文依据和课时安排的课程蓝图。');
  return blueprint;
}

async function effectiveFlow(db, flow) {
  const saved = flow.plan?.blueprintApproval;
  if (!saved || flow.status !== 'blueprint_pending') return flow;
  const inputs = await loadInputs(db, flow.notebookId);
  try {
    const current = verifiedBasis(inputs);
    if (saved.version === current.version && Number(saved.artifactId) === Number(current.artifact.id)) return flow;
  } catch (err) {
    if (!err.code) throw err;
  }
  return { ...flow, plan: { ...flow.plan, blueprintApproval: null }, requiredAction: {kind:'confirm_blueprint',items:[]} };
}

async function act(db, tenant, flow, action, args, expectedRev) {
  return withNotebookLock(db, flow.notebookId, async () => {
    let approval = null;
    if (action === 'approveCourseBlueprint') {
      const current = verifiedBasis(await loadInputs(db, flow.notebookId));
      if (Number(current.artifact.id) !== Number(args.artifactId) || current.version !== args.version) {
        throw new FlowError('BLUEPRINT_CHANGED', '进度表版本已变化，请刷新并核对后再确认。');
      }
      approval = { artifactId: current.artifact.id, version: current.version, approvedAt: new Date().toISOString(),
        lessonCount: current.plan.lessons.length, totalMinutes: current.plan.totalMinutes };
    }
    return applyTransition({tenant, flowId:flow.id, event:action, expectedRev,
      extraPatch:{plan:{...flow.plan, ...(args.courseDesign === true && approval ? {firstLessonOnly:false} : {}), blueprintApproval:approval}}});
  });
}
async function validateEntry(db, notebookId, expected) {
  const current = verifiedBasis(await loadInputs(db,notebookId));
  if (Number(current.artifact.id) !== Number(expected.artifactId) || current.version !== expected.version) {
    throw new FlowError('BLUEPRINT_CHANGED','请重新读取并确认当前蓝图。');
  }
}
module.exports = { act, effectiveFlow, validateEntry };

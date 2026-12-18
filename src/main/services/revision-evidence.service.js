'use strict';

const { readCourseBlueprint, readLessonBlueprint } = require('./teaching-plan-contract.service');
const courseStages = new Set(['schedule', 'report']);

function readRevisionEvidence(stage, lessonNumber, notebook, artifacts, audit = false) {
  try {
    const materials = notebook.courseMaterials || [];
    if (courseStages.has(stage)) {
      const blueprint = readCourseBlueprint(artifacts, materials);
      if (!blueprint) return { state: 'legacy' };
      const { artifact, version, plan } = blueprint;
      return {
        state: 'ready', artifactId: artifact.id, version, audience: plan.audience,
        lessons: (audit ? plan.lessons : plan.lessons.slice(0, 80)).map((lesson, i) => ({
          ...(audit ? {activities:lesson.activities} : {}), session: lesson.session, minutes: lesson.minutes, ...(plan.gradePlans?.[i] || {}),
        })),
      };
    }
    const blueprint = readLessonBlueprint(artifacts, materials, lessonNumber);
    if (!blueprint) return { state: 'legacy' };
    const { artifact, version, lesson, requirements } = blueprint;
    return {
      state: 'ready', artifactId: artifact.id, version, audience: lesson.audience, goal: lesson.gradeGoal || lesson.goal,
      minutes: lesson.minutes, boundaries: lesson.boundaries, visualDirection: lesson.visualDirection,
      ...(!audit?{requirementSummary:require('./lesson-requirements.service').brief(requirements)}:{}),
      ...(audit ? {activities:lesson.activities,goal:lesson.gradeGoal || lesson.goal,
        lessonNumber:Number(lessonNumber),lessonCount:artifact.content?.teachingPlan?.lessons?.length} : {}),
      points: (audit ? lesson.points : lesson.points.slice(0, 20)).map(point => ({
        title: point.title, objective: point.objective,
        ...(audit && point.additionalSources ? {additionalSources:point.additionalSources.map(s=>({locator:s.locator,name:s.name,excerpt:s.scopeOnly?undefined:s.excerpt}))} : {}),
        ...(point.source ? {
          locator: point.source.locator, materialId: point.source.materialId,
          ...(point.source.scopeOnly ? { scope: '仅供确定选题和学段，教学事实待补依据' } :
            { excerpt: audit ? point.source.excerpt : point.source.excerpt?.slice(0, 450) }),
        } : { teacherDesign: point.sourceNote }),
      })),
    };
  } catch (error) {
    if (!error.code) throw error;
    return { state: 'needs-review', reason: error.message };
  }
}

module.exports = { readRevisionEvidence };

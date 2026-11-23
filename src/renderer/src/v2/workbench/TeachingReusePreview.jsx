import React from 'react';
import './teaching-reuse-preview.css';

export default function TeachingReusePreview({ data, view, onOpen }) {
  const graph = view === 'school-map';
  if (!data?.record) return <p role="status">{data?.reason || '生成一轮有知识点与活动安排的课程蓝图后，这里可以预览复用方法和知识关系。'}</p>;
  const missingEvidence = Object.values(data.points).filter(point => point.needsEvidence).length;
  const state = { draft: '蓝图草稿', confirmed: '教师已确认蓝图', 'needs-review': '蓝图待重新复核' }[data.state];
  return <section className="reuse-preview" aria-label={graph ? '学校知识图谱预览' : '教研组复用草案'}>
    <header>
      <h3>{data.courseLabel}</h3>
      <p>{state} · {data.lessons.length} 节 · 共 {data.elapsedMinutes} 分钟</p>
      {missingEvidence > 0 && <p role="status">{missingEvidence} 项知识点待补充或核对教学依据。</p>}
      <p>查看范围为当前课程。校内共享请走校本共享库，由授权人员审核。</p>
    </header>
    {graph ? <>
      <h4>课次 → 知识点 → 依据</h4>
      <p>先按课次查知识点，再展开查资料位置和先修关系。换一门课试用时，可把相近知识点作为对照，回到两门课各自的原文核对。</p>
      <div className="reuse-path" role="list" aria-label="课程知识关系">
        {data.lessons.map(lesson => <article className="course-review-card" role="listitem" key={lesson.session}>
          <h5>{lesson.grade ? lesson.grade + ' · ' : ''}第 {lesson.session} 节</h5>
          <p>{lesson.topic}</p>
          {lesson.points.map(id => {
            const point = data.points[id];
            return <details key={id}>
              <summary>{point.title}{point.needsEvidence && <small className="reuse-evidence-gap"> · 待核对依据</small>}</summary>
              <p>{point.objective}</p>
              <p>{point.evidence ? [point.evidence.name, point.evidence.locator].filter(Boolean).join(' · ') : '教学活动设计 · ' + (point.sourceNote || '依据待核对')}</p>
              {point.sourceScope === 'catalog' && <p>目录说明选题和适用学段，具体教法、事实及操作规范需另有依据。</p>}
              {point.sourceScope === 'material' && <p>已定位到资料，请核对该段是否足以支撑这一项教学主张。</p>}
              {point.prerequisiteIds.length > 0 && <p>先修知识点 · {point.prerequisiteIds.map(key => data.points[key].title).join('、')}</p>}
            </details>;
          })}
          {!lesson.points.length && <p>本节尚无关联知识点。</p>}
        </article>)}
      </div>
    </> : <>
      <h4>可复用的教学方法草案</h4>
      <p>先明确不同学员要达到的目标，再从各节活动中挑选一种可以看见、可以检查的学习产物。试用时请记录是否适合本班和实际表现。</p>
      <div className="reuse-path">
        {data.lessons.map(lesson => <article className="course-review-card" key={lesson.session}>
          <h5>{lesson.grade ? lesson.grade + ' · ' : ''}第 {lesson.session} 节 · {lesson.minutes} 分钟</h5>
          {lesson.goal && <p>{lesson.goal}</p>}
          <p>课堂验收建议</p>
          {lesson.checks.length ? <ul>{lesson.checks.map((check, index) => <li key={index}>{check.evidence}</li>)}</ul> : <p>本节尚未记录可检查的任务。</p>}
        </article>)}
      </div>
      <h4>试用前要避开的坑</h4>
      <ul>
        <li>学段标记只说明课程适用范围。教学事实请回查相应原文，另行审核课堂活动设计。</li>
        <li>借用本课安排时，逐个学段核对学习任务和验收难度，课时变化后重新检查各环节分钟数。</li>
        <li>这里记录的是教学计划。请在试讲后补充学生作品、教师观察和实际用时，再考虑作为教研组示例分享。</li>
      </ul>
    </>}
    <details><summary>查看依据版本</summary><p>{data.record.kind} · 记录 {data.record.id} · {data.record.revision.slice(0, 12)}</p></details>
    <button type="button" className="wb-btn" onClick={() => onOpen({ product: 'schedule', lessonNumber: 0 })}>返回课程蓝图核对</button>
  </section>;
}

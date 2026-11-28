import React from 'react';
import AssessmentConversationWorkspace from './AssessmentConversationWorkspace';

const typeNames = { reading:'阅读', short_answer:'简答', practice:'实操', project:'项目', research:'调研' };
const config = {
  stage:'homework', label:'作业', title:'课后作业', unit:'项', id:'homeworkId', items:'tasks', collection:'homeworks',
  list:'homeworkListV2', get:'homeworkGetV2', generate:'homeworkLessonBatchStepV2', converse:'homeworkConversationV2', confirm:'homeworkConfirmV2',
  editHint:'例如，把第一项的交付物改成一页观察记录。', questionHint:'例如，第二项作业按哪些要点评分？',
  confirmText:'将当前作业保存为本节正式作业吗？保存后即可导出学生版或教师版 Word。',
  exports:[{label:'导出学生版 Word',method:'homeworkExportWordV2',params:{version:'student'}},
    {label:'导出教师版 Word',method:'homeworkExportWordV2',params:{version:'teacher'}}],
};
function renderItems(tasks) {
  return tasks.map((t,i) => <section key={t.id || i} aria-label={'第 '+(i+1)+' 项'}>
    <h4>第 {i+1} 项 · {t.title}</h4>
    <small>{[typeNames[t.type] || t.type, t.estimatedMinutes && (t.estimatedMinutes+' 分钟')].filter(Boolean).join(' · ')}</small>
    <p>{t.description}</p>
    {t.deliverables && <p><strong>交付要求　</strong>{t.deliverables}</p>}
    {[['知识点',t.knowledgePoints],['评分要点',t.evaluationCriteria],['参考资料',t.referenceMaterials]].map(([label,items])=>
      Array.isArray(items) && items.length>0 && <div key={label}><strong>{label}</strong><ul>{items.map((text,k)=><li key={k}>{text}</li>)}</ul></div>)}
  </section>);
}
export default function HomeworkConversationWorkspace(props) {
  return <AssessmentConversationWorkspace {...props} config={config} renderItems={renderItems}/>;
}

import React from 'react';
import AssessmentConversationWorkspace from './AssessmentConversationWorkspace';

const typeNames = { single:'单选题', multiple:'多选题', judge:'判断题', fill:'填空题', short_answer:'简答题' };
const config = {
  stage:'quiz', label:'测验', title:'在线测验', unit:'题', id:'quizId', items:'questions', collection:'quizzes',
  list:'quizListV2', get:'quizGetV2', generate:'quizLessonBatchStepV2', converse:'quizConversationV2', confirm:'quizConfirmV2',
  editHint:'例如，把第 2 题改为判断题，并更新答案和解析。', questionHint:'例如，第 2 题考查了哪个知识点？',
  confirmText:'将当前题目、答案和解析保存为本节正式测验吗？保存后即可导出课堂互动测验。',
  exports:[{label:'导出课堂测验',method:'quizExportClassroomHtmlV2'}],
};
function renderItems(questions) {
  return questions.map((q,i) => <section key={q.id || i} aria-label={'第 '+(i+1)+' 题'}>
              <h4>第 {i+1} 题 · {typeNames[q.type] || '题目'}</h4><p>{q.stem}</p>
              {(q.options || []).map((o,j)=><div key={j}>{typeof o==='string'?o:o.key+'．'+o.text}</div>)}
              <p><strong>答案　</strong>{Array.isArray(q.correctAnswer)?q.correctAnswer.join('、'):q.correctAnswer || '待补充'}</p>
              {q.explanation && <p><strong>解析　</strong>{q.explanation}</p>}
            </section>);
}
export default function QuizConversationWorkspace(props) {
  return <AssessmentConversationWorkspace {...props} config={config} renderItems={renderItems}/>;
}

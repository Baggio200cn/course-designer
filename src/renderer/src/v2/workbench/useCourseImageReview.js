import {useEffect, useRef, useState} from 'react';
import visual from '../../../../shared/ppt-visual-review';
import batchContext from '../../../../shared/batch-lesson-context';
import {needsVisualDraft} from './image-review-draft';

const {pageKey} = batchContext;
const merge = (pages, updated) => {
  const byKey = new Map(updated.map(p => [pageKey(p),p]));
  return pages.map(p => byKey.get(pageKey(p)) || p);
};
function valueOf(result) {
  if (!result?.success) throw new Error(result?.error || '服务器未返回配图方案');
  return result.data;
}
const message = e => String(e?.message || '配图请求失败');

export function useCourseImageReview({api,notebookId,pptStateRef,setPptState,generate}) {
  const [state,setState] = useState(null);
  const session = useRef(0);
  const pauseAfterLesson = useRef(false);
  const writing = useRef(false);
  const planning = useRef(null);
  useEffect(()=>{++session.current; writing.current=false; setState(null); return ()=>{++session.current;};},[notebookId]);
  const close = ()=>{++session.current; setState(null);};
  function syncPages(updated) {
    const old = pptStateRef.current;
    if (!Array.isArray(old?.pptPages)) return;
    const next = {...old,pptPages:merge(old.pptPages,updated)};
    pptStateRef.current=next;
    setPptState(next);
  }
  async function plan(items, token, options={}) {
    if (planning.current===token) return;
    planning.current=token;
    const unavailable = new Set((options.lessonsInfo || state?.lessonsInfo || []).filter(l=>l.planningReadiness?.ready===false).map(l=>l.lessonNumber));
    const targets = items.filter(p=>(!unavailable.has(Number(p._lessonNumber)) || options.draftOnly && Number(options.lessonNumber)===Number(p._lessonNumber)) && (!options.lessonNumber || Number(p._lessonNumber)===Number(options.lessonNumber)) &&
      (!options.pendingOnly || p.visualReview?.route==='pending' || p._planIssue || !p.visualReview?.teachingUse) &&
      (!options.missingOnly || needsVisualDraft(p)) &&
      !p.visualReview?.teacherEdited && !p.visualReview?.confirmed && !p.visualReview?.omitFromBatch &&
      !p.imagePath && !p.imageUrl);
    const lessons=[...new Set(targets.map(p=>p._lessonNumber))];
    pauseAfterLesson.current=false;
    const notices=unavailable.size ? ['上游待复核的课次已列出原因，可先处理资料齐备的课次。'] : [];
    try {
      for (const [i,ln] of lessons.entries()) {
        if (token!==session.current) return;
        setState(s=>s && {...s,_regen:true,_pauseRequested:false,notice:`正在规划第${ln}节（${i+1}/${lessons.length}），先写教学用途，再写画面建议。`});
        const pageKeys=targets.filter(p=>p._lessonNumber===ln).map(p=>({lessonNumber:ln,pageId:p.id}));
        const data=valueOf(await api.pptStoryboardPromptsV2({notebookId,courseTeachingPlan:true,lessons:[ln],pageKeys,...(options.draftOnly?{draftOnly:true}:{})}));
        if (token!==session.current) return;
        const updated=data.pages || [];
        syncPages(updated);
        setState(s=>s && {...s,items:merge(s.items,updated),referencePages:merge(s.referencePages,updated)});
        if (data.warning) {
          if (/请先核对本节教学设计及课件|课件缺少|缺少教学设计/.test(data.warning)) notices.push(`第${ln}节：${data.warning}`);
          else throw new Error(`第${ln}节：${data.warning}`);
        }
        if (pauseAfterLesson.current) {notices.push('已暂停，已准备的课次可以审阅。');break;}
      }
      if (token===session.current) setState(s=>s && {...s,notice:notices.join('；') || '可按课次查看教学用途和画面，优先处理例外。'});
    } catch (e) {
      if (token===session.current) setState(s=>s && {...s,error:message(e)});
    } finally {
      if (planning.current===token) planning.current=null;
      if (token===session.current) setState(s=>s && {...s,_regen:false});
    }
  }
  async function open(opts,candidates) {
    const token=++session.current;
    setState({opts,items:[],referencePages:[],_regen:true,notice:'正在读取已保存课件与已有配图。'});
    try {
      const data=valueOf(await api.pptStoryboardPromptsV2({notebookId,courseGallery:true}));
      if (token!==session.current) return;
      const referencePages=data.lessons.flatMap(l=>l.pages);
      const firstIsReference=!opts.lessonNumber && referencePages.some(p=>Number(p._lessonNumber)===1 && (p.imagePath||p.imageUrl));
      const keys=candidates ? new Set(candidates.map(pageKey)) : null;
      const items=referencePages.filter(p=>(opts.lessonNumber ? Number(p._lessonNumber)===Number(opts.lessonNumber) : !keys || keys.has(pageKey(p))) && visual.isBatchImageTarget(p) && (!firstIsReference || Number(p._lessonNumber)!==1) &&
        ((!p.imageUrl && !p.imagePath && !p.cutoutImagePath && !p.extraIllustration?.imagePath && !p.extraIllustration?.imageUrl) || (opts.replaceExisting && p._lessonNumber>1)));
      setState({opts,items,referencePages,lessonsInfo:data.lessons,_regen:Boolean(opts.lessonNumber)});
      if (opts.lessonNumber) await plan(referencePages,token,{lessonsInfo:data.lessons,lessonNumber:opts.lessonNumber,missingOnly:true});
    } catch(e) {
      if (token===session.current) setState(s=>s && {...s,_regen:false,error:message(e)});
    }
  }
  async function save(start, {lessonNumbers,items=state?.items,confirmAndGenerate=false}={}) {
    if (!state || state._regen || writing.current) return false;
    const token=session.current;
    const targets=new Set((lessonNumbers || [...new Set(items.map(p=>p._lessonNumber))]).map(Number));
    const selected=items.filter(p=>targets.has(Number(p._lessonNumber)));
    writing.current=true;
    setState(s=>s && {...s,_saving:true,error:''});
    try {
      let persisted=selected;
      if (!start || confirmAndGenerate) {
        for (const ln of targets) {
          const lesson=selected.filter(p=>Number(p._lessonNumber)===ln);
          if (!lesson.length) continue;
          const reviewPages=lesson.map(p=>({pageId:p.id,revision:p.revision,...draftFields(p),lessonDecision:p.visualReview?.lessonDecision || null,
            omitFromBatch:Boolean(p.visualReview?.omitFromBatch),confirmed:visual.isReviewed(p)}));
          const data=valueOf(await api.pptStoryboardPromptsV2({notebookId,courseLessonReviewSave:true,lessonNumber:ln,reviewPages,replaceExisting:state.opts.replaceExisting===true}));
          if (token!==session.current) return false;
          if (!Array.isArray(data.pages) || lesson.some(p=>!data.pages.some(s=>pageKey(s)===pageKey(p)))) throw Error('服务器未完整保存本节方案，尚未提交生成。');
          persisted=merge(persisted,data.pages);
          syncPages(data.pages);
          setState(s=>s && {...s,items:merge(s.items,data.pages),referencePages:merge(s.referencePages,data.pages),notice:`第${ln}节配图方案已保存。`});
        }
      }
      if (start) {
        const chosen=persisted.filter(p=>!p.visualReview?.omitFromBatch && visual.routePage(p)!=='none');
        if (!chosen.length || chosen.some(p=>visual.generationIssue(p) || !p.visualReview?.lessonApproval)) throw new Error('请先保存本节确认，再开始生成。');
        const lessons=[...new Set(chosen.map(p=>Number(p._lessonNumber)))];
        const lessonNumber=lessons.length===1 ? lessons[0] : null;
        if (state.opts.lessonNumber && Number(state.opts.lessonNumber)!==lessonNumber) throw Error('所选页面超出本节范围，请重新打开本节。');
        const run=await generate({...state.opts,lessonNumber,_confirmedPrompts:true,approvedPages:chosen});
        if (token===session.current) {
          if (state.opts.lessonNumber) setState(s=>s && {...s,submittedRun:run?.runId?{...run,status:'queued'}:run,
            notice:run?.runId?'已提交配图任务。':'制作请求已处理。'});
          else close();
        }
      }
      return true;
    } catch(e) {
      if (token===session.current) setState(s=>s && {...s,error:message(e)});
      return false;
    } finally {
      writing.current=false;
      if (token===session.current) setState(s=>s && {...s,_saving:false});
    }
  }
  async function machineReview({lessonNumber,items,repairExceptions=false}) {
    if (!state || writing.current || planning.current===session.current || !items.length) return false;
    writing.current=true;
    const token=session.current, sameSession=()=>session.current===token;
    setState(s=>s && {...s,_saving:true,error:'',notice:'正在保存修改并复核这些页面。'});
    const apply=updated=>{
      syncPages(updated);
      setState(s=>s && {...s,items:merge(s.items,updated),referencePages:merge(s.referencePages,updated)});
    };
    try {
      const local=items.filter(p=>Number(p._lessonNumber)===Number(lessonNumber));
      if (!local.length || local.length!==items.length) throw Error('机器复核应仅提交当前课次的修改页。');
      const reviewPages=local.map(p=>({pageId:p.id,revision:p.revision,...draftFields(p),
        omitFromBatch:Boolean(p.visualReview?.omitFromBatch),lessonDecision:p.visualReview?.lessonDecision||null,confirmed:false}));
      const saved=valueOf(await api.pptStoryboardPromptsV2({notebookId,courseLessonReviewSave:true,lessonNumber,reviewPages,replaceExisting:state.opts.replaceExisting===true}));
      if (!sameSession()) return false;
      apply(saved.pages);
      const savedIds=new Set(saved.pages.map(p=>String(p.id)));
      if (reviewPages.some(p=>!savedIds.has(String(p.pageId)))) throw Error('修改页未全部保存，请先重新读取当前课件。');
      const checked=valueOf(await api.pptStoryboardPromptsV2({notebookId,courseLessonMachineReview:true,lessonNumber,repairExceptions,
        reviewPages:saved.pages.map(p=>({pageId:p.id,revision:p.revision,...draftFields(p)}))}));
      if (!sameSession()) return false;
      const reviews=checked.reviews || [], confirmedIds=new Set(reviews.map(r=>String(r.pageId)));
      const updated=reviews.map(r=>r.page).filter(Boolean);
      if (updated.length) apply(updated);
      const missing=reviewPages.filter(p=>!confirmedIds.has(String(p.pageId)));
      const proposals=reviews.filter(r=>r.page && r.suggestion && !r.issue).map(r=>({
        pageId:r.pageId,revision:r.page.revision,...r.suggestion,lessonDecision:null,omitFromBatch:false,confirmed:false,
      }));
      if (proposals.length) {
        const adopted=valueOf(await api.pptStoryboardPromptsV2({notebookId,courseLessonReviewSave:true,lessonNumber,reviewPages:proposals,replaceExisting:state.opts.replaceExisting===true}));
        if (!sameSession()) return false;
        apply(adopted.pages);
      }
      setState(s=>s && {...s,notice:checked.warning || (missing.length || reviews.some(r=>r.issue)?'部分页面未完成复核，可只重试这些页。':'已保存复核后的提示词。可比较原稿，或直接确认本节。')});
      return reviews;
    } catch(e) {
      if(sameSession())setState(s=>s && {...s,error:message(e)});
      return false;
    } finally {
      writing.current=false;
      if(sameSession())setState(s=>s && {...s,_saving:false});
    }
  }
  const pause=()=>{pauseAfterLesson.current=true;setState(s=>s && {...s,_pauseRequested:true});};
  return {state,setState,close,open,save,pause,machineReview,reorder:options=>{
    if (state && !state._regen && !writing.current) return plan(state.items,session.current,options);
  }};
}
function draftFields(p) {
  return {teachingUnderstanding:p.visualReview?.teachingUnderstanding || '',teachingUse:p.visualReview?.teachingUse || '',imagePrompt:p.imagePrompt || ''};
}

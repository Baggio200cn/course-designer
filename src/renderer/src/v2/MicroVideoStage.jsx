/**
 * MicroVideoStage — 微课视频整套方案阶段（驭课 Agent v4.0.0 / Phase-9 C-3）
 *
 * 替换旧 VideoStage（仅生成提示词）。新阶段产出完整方案：
 *   完整脚本 + 分镜 + 即梦提示词 + 拍摄要点 + 剪辑节奏
 * 关键契约：storyboard.length === jimengPrompts.length，时长 90-150s（片头导入视频，每镜 ≤15s）
 */
import React from 'react';
import { buildFullVideoPrompt, buildSimulationBrief, inferPlatformAdvice } from './stage-helpers';   // F23/F24
import AssistantStatusAvatar from './AssistantStatusAvatar';
import ArtifactPanel from './ArtifactPanel';
import BatchLessonPanel from './BatchLessonPanel';   // 簇B-3：多节批量面板
import BatchReviewPanel from './BatchReviewPanel';   // 2026-08-21 第3批：②批量复核+AI修复
import { StageDivider } from './StageSection';

export default function MicroVideoStage({
  microVideoState,
  setMicroVideoState,
  assistantStatus,
  busy,
  handleGenerateMicroVideo,
  handleMicroVideoChatPatch,   // 2026-08-18：AI 讨论修改
  handleSaveMicroVideo,
  handleConfirmMicroVideo,
  handleOpenJimeng,
  handleOpenYukeStudio,
  handleCopyJimengPrompts,
  artifacts,
  dt,
  api,
  courseName,
  notebookId,
  batchLessons = [],          // 簇B-3：[{lessonNumber, topic, done}]
  onBatchGenerateLesson,      // 簇B-3：(lesson)=>Promise<{ok,error}>
  onGoNextStage,              // 2026-08-21：复核面板"全部确认/进入下一环节"
}) {
  // 2026-08-21 ②复核：批量完成 +1 触发质检重跑
  const [reviewToken, setReviewToken] = React.useState(0);
  const mv = microVideoState.microVideo || null;
  const storyboard = mv?.storyboard || [];
  const jimengPrompts = mv?.jimengPrompts || [];
  const totalDuration = mv?._stats?.totalDurationFromShots || 0;
  // F24：平台建议（AI 判定优先，旧产物规则兜底）
  const platformAdvice = mv ? inferPlatformAdvice(mv) : null;
  const advJojo = platformAdvice?.target === 'jojo';
  const switchPlatform = () => {
    const next = advJojo ? 'jimeng' : 'jojo';
    setMicroVideoState((prev) => {
      const cur = prev.microVideo; if (!cur) return prev;
      const nm = { ...cur, platformAdvice: { target: next, reason: '老师手动指定', mixNote: '', override: true } };
      return { ...prev, microVideo: nm, jsonText: JSON.stringify(nm, null, 2) };
    });
  };
  const durationOk = mv?._stats?.durationInRange === true;

  return (
    <section className="v2-stage-layout">
      <div className="v2-stage-center">
        {Array.isArray(batchLessons) && batchLessons.length >= 2 && typeof onBatchGenerateLesson === 'function' ? (
          <BatchLessonPanel notebookId={notebookId} postFix={{ label: 'AI 先修', run: (ln) => api.videoAutoFixV2({ notebookId: notebookId, lessonNumber: ln }) }} stageLabel="微课视频" lessons={batchLessons} generateOne={onBatchGenerateLesson} busy={busy} api={api}
            onBatchFinished={() => setReviewToken((t) => t + 1)}
            serverRun={{ stage: 'video', courseName: courseName || '', item: (l) => ({ courseName: courseName || '', videoTopic: l.topic || '', style: microVideoState.style || '写实教学风' }) }}
            settingsSlot={(
              /* 2026-08-26 F19④：风格前置——批量生成前先定风格，整批统一（此前下拉在精修区且没接线） */
              <div className="v2-inline-actions" style={{ alignItems: 'center', gap: 8, margin: '6px 0' }}>
                <label className="v2-label" style={{ margin: 0 }}>视频风格（整批统一，影响脚本与画面描述）</label>
                <select
                  value={microVideoState.style || '写实教学风'}
                  onChange={(e) => setMicroVideoState((prev) => ({ ...prev, style: e.target.value }))}
                  disabled={busy}
                >
                  <option value="写实教学风">写实教学风（实拍质感·真人教师）</option>
                  <option value="扁平卡通风">扁平卡通风（矢量插画·图形动画）</option>
                  <option value="国风简约">国风简约（水墨留白·淡雅配色）</option>
                </select>
              </div>
            )} />
        ) : null}
        {/* 2026-08-21 第3批复制：②批量复核（确定性质检 + AI修复 + 忽略）+ 批量导出，与讲稿/测验/作业同款 */}
        <StageDivider step={2} title="批量复核" subtitle="系统先标出哪几份要改，可一键 AI 修复" />
        <BatchReviewPanel notebookId={notebookId} stage="video" stageLabel="微课视频" api={api} autoFix refreshToken={reviewToken} onGoNextStage={onGoNextStage}
          onPreviewLesson={(it) => {
            const hit = (artifacts || []).filter((a) => a.type === 'video_prompt' && Number(a.metadata?.lessonNumber) === Number(it.lessonNumber))
              .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
            if (hit?.content) setMicroVideoState((prev) => ({ ...prev, targetLessonNumber: Number(it.lessonNumber), microVideo: hit.content, jsonText: JSON.stringify(hit.content, null, 2), artifactId: hit.id, confirmed: Boolean(hit.confirmed), videoTopic: hit.content.videoTopic || prev.videoTopic }));
            else window.alert(`第 ${it.lessonNumber} 节方案内容未载入，请刷新后再试`);
          }} />
        <div className="v2-inline-actions" style={{ marginTop: 8 }}>
          <button className="v2-btn v2-btn-secondary" disabled={busy}
            onClick={async () => {
              const r = await api.batchExportStageV2({ notebookId, stage: 'video' });
              if (!r?.success) { window.alert(`批量导出失败：${r?.error || '未知'}`); return; }
              window.alert(`已导出 ${r.data?.done}/${r.data?.total} 份微课方案 Word 到：\n${r.data?.dir}`);
            }}>
            📁 全部导出 Word（写入课程库 07-微课视频）
          </button>
        </div>
        <StageDivider id="yk-refine-zone" step={3} title="单节精修" subtitle="选目标节载入已有方案 → 读文档 → AI 讨论修改 → 保存 → 确认" />
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>微课视频整套方案</h3>
            <span className="v2-hint">每节课的片头导入视频：核心知识点提取 + 口播脚本 + 15 秒分镜片段 + 即梦提示词。时长 90-150s。</span>
          </div>
          <div className="v2-status-box">
            <span>助手状态</span>
            <AssistantStatusAvatar stage="video" status={assistantStatus} />
          </div>
          {/* 2026-08-18 老师反馈「没有每节课的链接」：微课方案按节生成——目标节是第一入口 */}
          <div className="v2-grid-two">
            <div>
              <label data-wb="lesson-picker" className="v2-label">目标节（本节讲什么，视频就讲什么）</label>
              <select data-wb="lesson-picker"
                value={microVideoState.targetLessonNumber || ''}
                onChange={(e) => {
                  const ln = Number(e.target.value) || null;
                  const lesson = (batchLessons || []).find((l) => Number(l.lessonNumber) === ln);
                  // 2026-08-21 精修入口：该节已有方案 → 直接载入（文档视图+AI讨论修改），没有才是待生成态
                  const existing = (artifacts || []).filter((a) => a.type === 'video_prompt' && a.status !== 'deleted' && Number(a.metadata?.lessonNumber) === ln)
                    .sort((a, b) => new Date(b.updatedAt || 0) - new Date(a.updatedAt || 0))[0];
                  setMicroVideoState((prev) => ({
                    ...prev,
                    targetLessonNumber: ln,
                    // 选节自动带出该节主题（老师可再手改收窄成某个知识点）
                    videoTopic: existing?.content?.videoTopic || lesson?.topic || prev.videoTopic || '',
                    ...(existing?.content ? { microVideo: existing.content, jsonText: JSON.stringify(existing.content, null, 2), artifactId: existing.id, confirmed: Boolean(existing.confirmed), chatReceipt: '' } : {}),
                  }));
                }}
              >
                <option value="">
                  {(batchLessons || []).length === 0
                    ? '⚠ 没有可选节（需先在教学设计阶段确认各节设计）'
                    : '— 请选择目标节 —'}
                </option>
                {(batchLessons || []).map((l) => (
                  <option key={l.lessonNumber} value={l.lessonNumber}>
                    {l.done ? '✅ ' : ''}第 {l.lessonNumber} 节 · {l.topic || '未命名'}{l.done ? '（已有方案，重新生成会新增一份）' : ''}
                  </option>
                ))}
              </select>
            </div>
            <div>
              <label className="v2-label">视频主题（选节后自动填，可改为本节某个知识点）</label>
              <input
                value={microVideoState.videoTopic || ''}
                onChange={(e) => setMicroVideoState((prev) => ({ ...prev, videoTopic: e.target.value }))}
                placeholder="例如：色彩搭配的视觉传达原理"
              />
            </div>
            <div>
              <label className="v2-label">视频风格</label>
              <select
                value={microVideoState.style || '写实教学风'}
                onChange={(e) => setMicroVideoState((prev) => ({ ...prev, style: e.target.value }))}
              >
                <option value="写实教学风">写实教学风</option>
                <option value="扁平卡通风">扁平卡通风</option>
                <option value="国风简约">国风简约</option>
              </select>
            </div>
          </div>
          {/* 2026-08-26 F19③⑥：精修区只精修——生成入口收敛到顶部批量面板（可只勾一节）；
              单节导出 Word 撤掉（批量「全部导出」保留归档）；确认＝确认本节，
              全部节确认后（contracts scope:all-lessons）才解锁实施报告 */}
          <div className="v2-inline-actions v2-field-top-gap">
            <button className="v2-btn v2-btn-secondary" onClick={() => handleSaveMicroVideo(microVideoState)} disabled={!mv}>
              保存
            </button>
            <button className="v2-btn v2-btn-secondary" onClick={handleConfirmMicroVideo} disabled={!microVideoState.artifactId}
              title="确认当前节的方案；该阶段所有节次全部确认后自动解锁实施报告">
              确认本节
            </button>
            <button className="v2-btn v2-btn-secondary" onClick={handleCopyJimengPrompts} disabled={jimengPrompts.length === 0}
              title="整段长视频提示词：即梦选「超长视频」/16:9/时长 ≥ 总时长，一次生成整条片头，无需逐镜拼接">
              复制长视频提示词
            </button>
            <button className="v2-btn v2-btn-secondary" onClick={handleOpenJimeng} title="复制提示词并跳转即梦">打开即梦</button>
            <button className="v2-btn v2-btn-secondary" onClick={handleOpenYukeStudio} title="复制提示词并跳转自有微课创作平台">打开微课创作平台</button>
            {/* 2026-08-26 F19⑥：单节「导出 Word」撤掉——微课交付物是提示词+脚本，归档走批量「全部导出」 */}
          </div>
        </div>

        <div className="v2-stage-banner stage-video">
          <div className="v2-stage-banner-copy">
            <span>方案概览</span>
            <strong>{mv?.videoTopic || courseName || '本节核心要点'}</strong>
            <p>分镜 {storyboard.length} · 提示词 {jimengPrompts.length} · 时长 {totalDuration}s</p>
          </div>
          <div className="v2-metric-grid">
            <div className="v2-metric-card">
              <span>分镜=提示词</span>
              <strong>{storyboard.length === jimengPrompts.length && storyboard.length > 0 ? '是' : '否'}</strong>
            </div>
            <div className="v2-metric-card">
              <span>时长 90-150s</span>
              <strong>{durationOk ? '是' : '否'}</strong>
            </div>
            <div className="v2-metric-card">
              <span>已确认</span>
              <strong>{microVideoState.confirmed ? '是' : '否'}</strong>
            </div>
          </div>
        </div>

        {/* 2026-08-18 老师反馈「应该是word文档 + AI助手讨论修改 + 确认输出」：
            方案主视图改为可读文档（口播脚本/分镜表/拍摄指南），AI 讨论区就地修改，
            JSON 收进"高级"折叠区（老师不用面对代码）。 */}
        {mv ? (
          <div className="v2-panel">
            <div className="v2-panel-head">
              <h3>💬 和 AI 讨论修改</h3>
              <span className="v2-hint">一句话说清改哪里，AI 改完直接更新下方文档。满意后点「保存」→「确认本节」；归档用顶部「全部导出 Word」。</span>
            </div>
            <div style={{ display: 'flex', gap: 8 }}>
              <input
                style={{ flex: 1 }}
                value={microVideoState.chatInstruction || ''}
                onChange={(e) => setMicroVideoState((prev) => ({ ...prev, chatInstruction: e.target.value }))}
                onKeyDown={(e) => { if (e.key === 'Enter' && !busy) handleMicroVideoChatPatch?.(); }}
                placeholder="例如：第3镜时长改成8秒 / 口播开头再口语化一点 / 删掉第5镜"
                disabled={busy}
              />
              <button className="v2-btn v2-btn-primary" onClick={() => handleMicroVideoChatPatch?.()} disabled={busy || !(microVideoState.chatInstruction || '').trim()}>
                让 AI 修改
              </button>
            </div>
            {microVideoState.chatReceipt ? (
              <p className="v2-hint" style={{ marginTop: 6 }}>{microVideoState.chatReceipt}</p>
            ) : null}
          </div>
        ) : null}

        {mv ? (
          <div className="v2-panel">
            <div className="v2-panel-head">
              <h3>📄 方案文档</h3>
              <span className="v2-hint">与批量导出 Word 同结构。有未保存修改时记得点「保存」。</span>
            </div>
            {/* ── 口播脚本 ── */}
            <h4 style={{ margin: '8px 0 4px' }}>一、口播脚本</h4>
            <div style={{ fontSize: 13, lineHeight: 1.8 }}>
              <p><strong>开场（{mv.narrationScript?.intro?.duration || 0}s · {mv.narrationScript?.intro?.tone || ''}）：</strong>{mv.narrationScript?.intro?.text || ''}</p>
              {(mv.narrationScript?.body || []).map((b, i) => (
                <p key={i}><strong>{b.section}（{b.duration}s）：</strong>{b.narration}</p>
              ))}
              <p><strong>收尾（{mv.narrationScript?.outro?.duration || 0}s）：</strong>{mv.narrationScript?.outro?.text || ''}
                {mv.narrationScript?.outro?.callToAction ? <em>（行动号召：{mv.narrationScript.outro.callToAction}）</em> : null}</p>
            </div>
            {/* ── 视频生成提示词（F23：三种投喂形态；F24：AI 平台甄别置顶）── */}
            <h4 style={{ margin: '12px 0 4px' }}>二、视频生成提示词</h4>
            {platformAdvice ? (
              <div style={{ background: advJojo ? '#F5F3FF' : '#F0F9FF', border: `1.5px solid ${advJojo ? '#8B5CF6' : '#0EA5E9'}`, borderRadius: 8, padding: '8px 12px', margin: '4px 0 10px', fontSize: 13 }}>
                🤖 <strong>AI 平台建议：{advJojo ? '微课创作平台 JOJO Director（2D/3D 虚拟仿真向）' : '即梦（影像叙事长视频）'}</strong>
                {platformAdvice.inferred ? <span style={{ color: '#94A3B8', fontSize: 11 }}>（规则判定·重新生成后由 AI 按内容判定）</span> : null}
                {platformAdvice.override ? <span style={{ color: '#B45309', fontSize: 11 }}>（老师手动指定）</span> : null}
                <div style={{ color: '#475569', marginTop: 2 }}>{platformAdvice.reason}{platformAdvice.mixNote ? `；附注：${platformAdvice.mixNote}` : ''}</div>
                <div className="v2-inline-actions" style={{ marginTop: 6 }}>
                  {advJojo ? (
                    <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={handleOpenYukeStudio}
                      title="复制微课脚本并打开微课创作平台">🚀 复制脚本并打开微课创作平台</button>
                  ) : (
                    <button className="v2-btn v2-btn-xs v2-btn-primary" onClick={handleOpenJimeng}
                      title="复制整段长视频提示词并打开即梦">🚀 复制提示词并打开即梦</button>
                  )}
                  <button className="v2-btn v2-btn-xs v2-btn-secondary" onClick={switchPlatform}
                    title="不认同建议？切到另一平台（改完点上方「保存」落库，本节记住你的选择）">改用{advJojo ? '即梦' : '微课创作平台'}</button>
                </div>
              </div>
            ) : null}
            {/* ①整段长视频：主推——即梦超长视频一条提示词出整条片头 */}
            <div style={{ background: '#F0F9FF', border: '1px solid #BAE6FD', borderRadius: 6, padding: '8px 10px', marginBottom: 8 }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <strong style={{ fontSize: 13 }}>① 整段长视频提示词{platformAdvice ? (advJojo ? <span style={{ color: '#94A3B8', fontWeight: 400 }}>（备选）</span> : <span style={{ color: '#0369A1', fontWeight: 400 }}>（AI 推荐）</span>) : null}</strong>
                <button className="v2-btn v2-btn-xs v2-btn-secondary"
                  onClick={async () => { try { await navigator.clipboard.writeText(buildFullVideoPrompt(mv)); window.alert('已复制。到即梦选「超长视频」、16:9、时长设为不小于总时长，一次生成整条片头。'); } catch (_) { window.alert('复制失败'); } }}>
                  📋 复制
                </button>
              </div>
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.7, margin: 0, fontFamily: 'inherit', maxHeight: 220, overflowY: 'auto' }}>{buildFullVideoPrompt(mv)}</pre>
              <div style={{ fontSize: 11, color: '#0369A1', marginTop: 4 }}>
                💡 即梦支持上传参考素材：可把本节课件首页图上传后在提示词里加「@图片1 统一画面风格」；教师出镜可再传照片 @引用。
              </div>
            </div>
            {/* ②分镜逐段：留给单镜重生成/精修 */}
            <div style={{ fontSize: 12, color: '#64748B', margin: '6px 0 4px' }}>② 分镜提示词（逐镜生成/单镜重做时用）</div>
            <div style={{ overflowX: 'auto' }}>
              <table className="v2-table" style={{ fontSize: 12 }}>
                <thead>
                  <tr><th>镜</th><th>时长</th><th>画面</th><th>机位/灯光</th><th>分段提示词</th></tr>
                </thead>
                <tbody>
                  {storyboard.map((s, i) => {
                    const jp = jimengPrompts.find((p) => p.shotNumber === s.shotNumber) || {};
                    return (
                      <tr key={i}>
                        <td>{s.shotNumber}</td>
                        <td>{s.duration}s</td>
                        <td>{s.visualDescription}</td>
                        <td>{s.cameraAngle} · {s.lighting}</td>
                        <td style={{ maxWidth: 320 }}>{jp.prompt || ''}</td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            {/* ③微课创作平台投喂稿：JOJO 主打类虚拟仿真 2D/3D，与即梦分工 */}
            <div style={{ background: '#F5F3FF', border: '1px solid #DDD6FE', borderRadius: 6, padding: '8px 10px', margin: '8px 0' }}>
              <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 4 }}>
                <strong style={{ fontSize: 13 }}>③ 微课创作平台投喂稿（2D/3D 虚拟仿真向）{platformAdvice ? (advJojo ? <span style={{ color: '#6D28D9', fontWeight: 400 }}>（AI 推荐）</span> : <span style={{ color: '#94A3B8', fontWeight: 400 }}>（备选）</span>) : null}</strong>
                <button className="v2-btn v2-btn-xs v2-btn-secondary"
                  onClick={async () => { try { await navigator.clipboard.writeText(buildSimulationBrief(mv)); window.alert('已复制。打开微课创作平台粘贴到输入框即可开工。'); } catch (_) { window.alert('复制失败'); } }}>
                  📋 复制
                </button>
              </div>
              <pre style={{ whiteSpace: 'pre-wrap', fontSize: 12, lineHeight: 1.7, margin: 0, fontFamily: 'inherit' }}>{buildSimulationBrief(mv)}</pre>
            </div>
            {/* ── 拍摄指南 ── */}
            <h4 style={{ margin: '12px 0 4px' }}>三、拍摄与剪辑指南</h4>
            <div style={{ fontSize: 13, lineHeight: 1.8 }}>
              <p><strong>设备：</strong>{(mv.shootingGuide?.equipmentRecommendation || []).join('、')}</p>
              <p><strong>场地：</strong>{mv.shootingGuide?.location || ''}　<strong>灯光：</strong>{mv.shootingGuide?.lightingTips || ''}</p>
              <p><strong>收音：</strong>{mv.shootingGuide?.soundTips || ''}　<strong>出镜：</strong>{mv.shootingGuide?.presenterTips || ''}</p>
              {mv.editingRhythm ? (
                <p><strong>剪辑节奏：</strong>{typeof mv.editingRhythm === 'string' ? mv.editingRhythm : Object.values(mv.editingRhythm).filter((x) => typeof x === 'string').join('；')}</p>
              ) : null}
            </div>
            {/* ── 高级：JSON ── */}
            <details style={{ marginTop: 10 }}>
              <summary className="v2-hint" style={{ cursor: 'pointer' }}>⚙ 高级：直接编辑方案 JSON（一般不需要）</summary>
              <textarea
                className="v2-code"
                rows={16}
                value={microVideoState.jsonText || ''}
                onChange={(e) => setMicroVideoState((prev) => ({ ...prev, jsonText: e.target.value }))}
              />
            </details>
          </div>
        ) : (
          <div className="v2-panel">
            <p className="v2-hint">本节还没有方案——请到顶部「多节批量」面板生成（可只勾选本节）；生成后回这里精修。</p>
          </div>
        )}
      </div>

      <div className="v2-stage-right">
        <div className="v2-panel">
          <div className="v2-panel-head">
            <h3>分镜清单</h3>
            <span className="v2-hint">每个分镜含拍摄要点 + 即梦提示词。</span>
          </div>
          {storyboard.length === 0 ? (
            <p className="v2-hint">尚未生成。</p>
          ) : (
            <ol className="v2-numbered-list">
              {storyboard.map((shot, i) => (
                <li key={i}>
                  <strong>{shot.type || `镜头 ${i + 1}`}</strong>
                  <span> · {shot.duration || '—'}s</span>
                  {shot.description ? <p className="v2-hint">{shot.description}</p> : null}
                </li>
              ))}
            </ol>
          )}
        </div>

        <ArtifactPanel
          artifacts={artifacts}
          title="微课视频产物"
          hint="artifact_type='video_prompt'"
          onOpenFile={(storagePath) => api.openResource(storagePath)}
          dt={dt}
        />
      </div>
    </section>
  );
}

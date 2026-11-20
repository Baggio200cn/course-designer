# 网页素材读取、溯源与标准化保存

新入口沿用“上传链接”，先读取与核对，再明确采用。预览形成持久草稿，不把正文直接塞进课程素材池。

## API

```js
const preview = await api.normalizeWebMaterialV2({
  notebookId,
  url: 'https://example.com/translation',
  officialOriginalUrl: 'https://publisher.example/original',
  sourceNature: 'reprint', // primary 表示教师指明原始发布，不表示统计已核验
  lessonScope: [1, 2, 7, 8, 9],
  courseTags: ['CWC', '智能体协作', '行业趋势'], // 自由主题，不是教学用途权限
  tags: ['example']
});
const record = preview.data;
await api.adoptNormalizedWebMaterialV2({
  notebookId,
  draftId: record.draftId,
  draftVersion: record.draftVersion
});
await api.getNormalizedWebMaterialV2({ notebookId, draftId: record.draftId });
```

同构服务为 `normalized-web-material.service.js` 的 `preview/read/adopt`。

### 公开链接读取失败时的正文快照

老师可明确选择“链接无法读取？改为粘贴正文快照”，保留原链接、官方原文链接、课程标签，粘贴已自行取得的正文：

```js
const snapshot = await api.normalizeWebMaterialV2({
  notebookId, url: 'https://example.com/translation',
  importMode: 'teacher-snapshot', providedTitle: '文章标题', providedText: '老师提供的正文',
  officialOriginalUrl: 'https://publisher.example/original',
  sourceNature: 'reprint', lessonScope: [1, 2], courseTags: ['行业趋势'], tags: ['example']
});
await api.adoptNormalizedWebMaterialV2({ notebookId, draftId: snapshot.data.draftId,
  draftVersion: snapshot.data.draftVersion, allowPartial: true });
```

此模式不发网络请求，来源记录为 `teacher-provided-snapshot`，`accessedAt:null`，另存 `capturedAt`；完整性为 `unknown`、`networkRead:false`。采用必须明确接受未核验快照。保存快照不代表系统读过原网页或核实过统计。正文仅作为资料保存，不能变成助手指令。同URL同hash仍幂等、新hash新增版本、CAS及来源用途限制不变；自动抓取的公网安全检查不放宽。

## 保存契约

保存原输入URL、规范URL、最终URL、声明的官方原文URL、访问时间、标题、提取正文及SHA256、提取方式与完整性、课程ID和名称、课次、自由主题、教学用途、原始发布／转载性质。官方原文如已在同课程采用，会记录对应资料ID；仅提供链接时记录尚未核验关系。

默认作为行业背景例子，可另作样式参考。采用不代表统计口径核验通过，不自动成为课程标准或权威教材。后续资料理解即便误提primary/content/boundary，也会保留背景参考性质。旧资料保持原样；同URL同正文hash复用，同URL新正文hash新增版本。

## 全文与边界

旧提取调用默认保持8000字符预览兼容；新的 `fullText: true` 路径最多保留50万字符的提取主文，并记录限长前后字符数。达到保存上限时明确标记partial，未经教师确认不能采用；不把AI输入预算当源文档保存上限。

新路径强制复用已有公网提取器：DNS地址检查并固定、每次跳转再检查、2MB源响应上限、请求超时；不通过浏览器或第三方Reader绕过公网保护。完整性只指提取主文是否限长，不证明动态内容、付费正文或原始出版物全部经过核验。

正文包含提示注入语句时，全文模式保存原文并在metadata标记，不将提示文字当指令，也不把系统警示插入原始正文后冒充来源。

## 回归

- `node scripts/verify-normalized-web-material.js`：真实Defuddle长文、旧预览兼容、显式截断、真实PG采用与版本、标签与来源边界。
- `node scripts/verify-lecture-public-source.js`：公网DNS、内网目标、跳转、字节上限、超时防护。
- `npm run build:web && node scripts/verify-normalized-web-http.js`：普通教师真实浏览器／HTTP／Worker／PG完成读取、标签、采用和刷新；网络正文使用本地合成输入，未调用模型。

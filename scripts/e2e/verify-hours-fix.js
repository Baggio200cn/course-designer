// 离线验证学时修复（不调 API）：把首跑那份 28/44/4=76 的进度表喂回修复后的 normalizeSchedule
const fs=require('fs'),path=require('path');
const { _internal } = require(path.resolve('src/main/services/schedule.service'));
const sch = JSON.parse(fs.readFileSync('C:/Users/Zhaol/Desktop/驭课_8阶段全流程测试_吕老师/1_教学进度表/schedule.json','utf8'));
console.log('修复前(首跑产物 header):', `总${sch.header.totalHours} = 理论${sch.header.theoryHours}+实训${sch.header.practiceHours}+考核${sch.header.examHours}`,
  '→ 和 =', sch.header.theoryHours+sch.header.practiceHours+sch.header.examHours, sch.header.theoryHours+sch.header.practiceHours+sch.header.examHours===sch.header.totalHours?'✅':'❌ 矛盾');
// 用原始 header(28/44/4) + 真实 36 行重新 normalize
const reparsed = _internal.normalizeSchedule({ header: sch.header, schedule: sch.schedule, evaluation: sch.evaluation, objective: sch.objective, keyPoints: sch.keyPoints, difficulties: sch.difficulties, methods: sch.methods }, { totalHours:72, hoursPerSession:2, minutesPerHour:45, teacher:'吕智嫔', school:'广州纺校' });
const h = reparsed.header;
const sum = h.theoryHours+h.practiceHours+h.examHours;
console.log('修复后(派生 header):     ', `总${h.totalHours} = 理论${h.theoryHours}+实训${h.practiceHours}+考核${h.examHours}`,
  '→ 和 =', sum, sum===h.totalHours?'✅ 恒等总学时':'❌ 仍不等');

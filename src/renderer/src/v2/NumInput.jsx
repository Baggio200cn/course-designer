/**
 * NumInput — 数字输入框（2026-08-06 老师实测事故后统一改造）
 *
 * 老师原话：「还是不能填写编辑，另外就是学时，怎么还是用选择，直接填写就好」
 *
 * 事故复盘：
 *   全项目 21 处数字字段用的都是 `<input type="number" min max step>`。
 *   它有两个对老师极不友好的行为：
 *     ① **鼠标滚轮划过就静默改数值** —— 建课弹窗很长必须滚动，
 *        光标经过"每学时分钟数"时滚轮把它一路滚到 min=20，
 *        老师看到的现象就是"填不了、值乱变"。这是本次事故的直接原因。
 *     ② 上下箭头（stepper）占位、点一下跳一档，老师想直接打字反而被干扰。
 *
 * 因此本组件：
 *   - 用 `type="text"` + `inputMode="numeric"`（手机端仍弹数字键盘）；
 *   - **禁用滚轮改值**（即使将来有人改回 number 也拦得住）；
 *   - 只允许输入数字与小数点，其余字符直接过滤，不弹窗打断老师；
 *   - **不做 min/max 钳制**——钳制会在老师打字中途改写他的输入（打 4 想打 40，被钳成 20）。
 *     范围校验放到提交时做，提示清楚即可。
 */
import React from 'react';

export default function NumInput({
  value,
  onChange,
  placeholder = '',
  allowDecimal = false,
  style = {},
  className = '',
  disabled = false,
  title = '',
  'aria-label': ariaLabel,
  onBlur,          // 2026-09-26 B6：数字框失焦也要落库（原来只有文本框失焦才保存，数字只改不保存）
}) {
  const handle = (e) => {
    const raw = String(e.target.value ?? '');
    // 只留数字（可选小数点）；空字符串合法（老师清空后再输入）
    const cleaned = allowDecimal
      ? raw.replace(/[^\d.]/g, '').replace(/(\..*)\./g, '$1')
      : raw.replace(/\D/g, '');
    if (typeof onChange === 'function') onChange(cleaned);
  };

  return (
    <input
      type="text"
      inputMode="numeric"
      autoComplete="off"
      className={className}
      disabled={disabled}
      title={title}
      aria-label={ariaLabel}
      value={value ?? ''}
      placeholder={placeholder}
      style={style}
      onChange={handle}
      onBlur={onBlur}
      // 双保险：滚轮永远不改值（type=text 本就不会，但防以后有人改回 number）
      onWheel={(e) => { e.currentTarget.blur(); }}
    />
  );
}

import React from 'react';
import roles from './assets/workflow-roles.webp';
import westie from './assets/jojo-westie.webp';

import blueprint from '../../assets/blueprint-assistant.png';

const cells = { material: [0, 0], schedule: [1, 0], pptRefs: [2, 0], report: [0, 1], design: [1, 1], ppt: [2, 1], lecture: [0, 2], quiz: [1, 2], homework: [2, 2] };
export { westie };
export default function WorkflowRole({ role, size = 32, className }) {
  const style = { width: size, height: size, flex: '0 0 auto', display: 'inline-block', verticalAlign: 'middle' };
  const image = role === 'video' ? westie : role === 'schedule' ? blueprint : null;
  if (image) return <img className={className} src={image} alt="" aria-hidden="true" style={{ ...style, objectFit: 'contain' }} />;
  const [x, y] = cells[role] || [0, 0];
  return <span className={className} aria-hidden="true" style={{ ...style, backgroundImage: `url(${roles})`, backgroundSize: '300% 300%', backgroundPosition: `${x * 50}% ${y * 50}%`, backgroundRepeat: 'no-repeat' }} />;
}
